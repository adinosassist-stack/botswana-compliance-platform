import {projectInvoiceLifecycle} from '../../server/essentials-invoice-lifecycle.mjs';
// Read-only outcome candidate. Existing authoritative records are the source of
// truth; no schema, writes, notifications, provider calls, or retry capability.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const time=(t,n)=>Number.isSafeInteger(t)&&t>0&&t<=n;
const fmt=n=>'P'+(n/100).toFixed(2);
const date=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
const MAX=25;
const stateKey=o=>JSON.stringify([o.state,o.outstandingMinor??null,o.invoiceId??null,null]);
export function createKikiOutcomeTracker({env,loadTracked,clock=Date.now,businessClock,pilotEnabled=false}={}){
  if(!env?.DB||typeof loadTracked!=='function'||typeof businessClock!=='function')throw Error('kiki_outcome_dependencies_required');
  const first=(sql,...args)=>env.DB.prepare(sql).bind(...args).first();
  async function owner(auth){
    if(pilotEnabled!==true||env.THEBE_PROACTIVE_ALERTS_ENABLED!=='true'||auth?.role!=='owner'||!id(auth.tenant_id)||!id(auth.user_id))
      throw Error('kiki_outcome_disabled');
    if((await first("SELECT 1 AS active FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active'",auth.tenant_id,auth.user_id))?.active!==1)
      throw Error('kiki_owner_required');
  }
  async function invoice(tenantId,recordId,asOf){
    const r=await first("SELECT i.id,i.tenant_id,i.status,i.currency,i.total_minor,i.due_on,COALESCE((SELECT SUM(CASE WHEN a.entry_type='apply' THEN a.amount_minor ELSE -a.amount_minor END) FROM finance_invoice_allocations a WHERE a.tenant_id=i.tenant_id AND a.invoice_id=i.id),0) allocated_minor FROM finance_invoices i WHERE i.tenant_id=? AND i.id=?",tenantId,recordId);
    if(!r||r.id!==recordId||r.tenant_id!==tenantId)return null;
    const life=projectInvoiceLifecycle({tenantId,asOf,invoice:{tenantId:r.tenant_id,status:r.status,currency:r.currency,totalMinor:r.total_minor,allocatedMinor:r.allocated_minor,dueDate:r.due_on}});
    if(life.status==='paid')return {state:'invoice_paid',outstandingMinor:0};
    if(life.status==='cancelled')return {state:'invoice_void',outstandingMinor:0};
    return {state:'invoice_open',outstandingMinor:life.outstandingMinor};
  }
  async function quote(tenantId,recordId){
    if(env.QUOTATION_COMMERCIAL_ENABLED!=='true')return null;
    const r=await first("SELECT q.tenant_id,q.id,q.status AS quote_status,i.id AS invoice_id,i.status AS invoice_status,i.revision AS invoice_revision FROM quotation_commercial_documents q LEFT JOIN quotation_commercial_documents i ON i.tenant_id=q.tenant_id AND i.source_quote_id=q.id AND i.kind='invoice' WHERE q.tenant_id=? AND q.id=? AND q.kind='quote'",tenantId,recordId);
    if(!r||r.id!==recordId||r.tenant_id!==tenantId||r.quote_status!=='issued')return null;
    if(r.invoice_id===null)return {state:'quote_awaiting_conversion'};
    if(!id(r.invoice_id)||!Number.isSafeInteger(r.invoice_revision)||r.invoice_revision<1||!['draft','issued'].includes(r.invoice_status))return null;
    return {state:r.invoice_status==='issued'?'invoice_issued_from_quote':'invoice_draft_from_quote',invoiceId:r.invoice_id,invoiceRevision:r.invoice_revision};
  }
  function message(prior,next){
    const p=prior?.state;
    if(next.state==='invoice_paid')return 'Finance records show this invoice fully paid.';
    if(next.state==='invoice_void')return 'The invoice was voided, not recorded as paid.';
    if(next.state==='invoice_draft_from_quote')return 'A draft invoice was created from the quotation; it has not been issued.';
    if(next.state==='invoice_issued_from_quote')return 'An invoice was issued from the quotation. Payment is separate.';
    if(next.state==='invoice_open'&&p==='invoice_paid')return 'The invoice has an outstanding balance again: '+fmt(next.outstandingMinor)+'. Check recorded allocation reversals.';
    if(next.state==='invoice_open')return 'The current outstanding amount is '+fmt(next.outstandingMinor)+'.';
    if(next.state==='quote_awaiting_conversion')return 'No linked invoice is currently recorded for this quotation.';
    return '';
  }
  return async function check(auth,{quietHours=false}={}){
    await owner(auth);
    const now=clock(),asOf=businessClock(new Date(now)).date;
    if(!date(asOf)||!Number.isSafeInteger(now))throw Error('invalid_check_time');
    // loadTracked is authoritative host-owned state, not supplied by a browser or model.
    const rows=await loadTracked({tenantId:auth.tenant_id,ownerId:auth.user_id,limit:MAX});
    if(!Array.isArray(rows)||rows.length>MAX)throw Error('outcome_scope_invalid');
    const items=[],changes=[],unknown=[],seen=new Set(),duplicates=new Set();
    for(const t of rows){
      const k=t?.kind+':'+t?.recordId;
      if(seen.has(k))duplicates.add(k);
      seen.add(k);
    }
    for(const t of rows){
      if(t?.tenantId!==auth.tenant_id||t?.ownerId!==auth.user_id||!id(t.recordId)||!['overdue_invoice','quote_followup'].includes(t.kind)||!time(t.trackedAt,now)||duplicates.has(t.kind+':'+t.recordId))continue;
      if(t.lastNotifiedKey!==null&&t.lastNotifiedKey!==undefined&&(typeof t.lastNotifiedKey!=='string'||t.lastNotifiedKey.length>512))continue;
      let next=null;
      try{next=await(t.kind==='overdue_invoice'?invoice(auth.tenant_id,t.recordId,asOf):quote(auth.tenant_id,t.recordId))}catch{}
      // Missing/inaccessible/capped/invalid evidence does not prove completion.
      if(!next){unknown.push({kind:t.kind,recordId:t.recordId,state:'verification_unavailable'});continue;}
      const key=stateKey(next),entry={kind:t.kind,recordId:t.recordId,...next,observedAt:now,notifyKey:key};
      items.push(entry);
      // Initial tracking is already known open; notify only confirmed changes.
      // Trackers may explicitly store baseline open evidence when created.
      if(t.lastNotifiedKey!==key&&(t.lastNotifiedKey!=null||!['invoice_open','quote_awaiting_conversion'].includes(next.state))){
        changes.push({...entry,summary:message(t.lastVerifiedOutcome,next)});
      }
    }
    await owner(auth);
    return {state:'review_only',observedAt:now,items,unknown,changes,attention:quietHours===true?[]:changes,
      quietHours:quietHours===true,sendAuthorized:false,executionAllowed:false,complete:false};
  };
}
