// Offline candidate. No provider calls, credentials, writes, model or send capability.
// The host must construct snapshots exclusively from authenticated same-owner loaders.
const MAX_AGE=5*60*1000, MAX_ITEMS=10;
const cleanId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const cleanRef=v=>typeof v==='string'&&v.length<=80&&/^[A-Za-z0-9 ._/-]+$/.test(v)?v:null;
const validTime=(v,now)=>Number.isSafeInteger(v)&&v<=now&&v>0;
const isoDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const scope=(v,p)=>v?.tenantId===p.tenantId&&v?.ownerId===p.ownerId;
const usable=(v,p,now)=>scope(v,p)&&v.enabled===true&&validTime(v.checkedAt,now)&&now-v.checkedAt<=MAX_AGE;
export function prepareDailyQueue({principal,business,inbox,now,businessDate}){
  if(!cleanId(principal?.tenantId)||!cleanId(principal?.ownerId)||principal.role!=='owner'||principal.authenticated!==true||
     !Number.isSafeInteger(now)||!isoDate(businessDate))throw Error('owner_scope_required');
  const sources={business:'unavailable',gmail:inbox===null||inbox===undefined?'not_checked':'not_connected'};
  const candidates=new Map(), conflicts=new Set();
  function add(row){
    if(conflicts.has(row.key))return;
    const prior=candidates.get(row.key);
    if(prior&&JSON.stringify(prior)!==JSON.stringify(row)){candidates.delete(row.key);conflicts.add(row.key);return;}
    if(!prior)candidates.set(row.key,row);
  }
  if(usable(business,principal,now)&&business.data?.settings?.enabled===true&&business.data.executionAllowed===false&&
    Array.isArray(business.data.items)&&business.data.items.length<=1000){
    sources.business='current';
    for(const kind of ['overdue_invoice','quote_followup']){
      const available=business.data.sourceAvailability?.[kind];
      if(!available?.available||!available?.complete){sources.business='partial';continue;}
      for(const i of business.data.items){
        if(i.kind!==kind||i.visible!==true||i.stale!==false||i.paused!==false||i.state!=='open'||i.executionAllowed!==false||
          !Array.isArray(i.evidence)||i.evidence.length>20||!Array.isArray(i.drafts))continue;
        for(const e of i.evidence){
          if(!cleanId(e.id))continue;
          const ref=cleanRef(e.number); if(!ref)continue;
          // Source-generated private draft only; it cannot be used as send authority.
          const matching=i.drafts.filter(d=>d.recordId===e.id&&typeof d.text==='string'&&d.text.length>0&&d.text.length<=1000);
          if(matching.length!==1)continue;
          const invoice=kind==='overdue_invoice';
          if(invoice&&(e.source!=='finance_invoices'||!isoDate(e.dueOn)||e.dueOn>=businessDate||!Number.isSafeInteger(e.outstandingMinor)||e.outstandingMinor<=0))continue;
          const updated=invoice?Date.parse(e.dueOn):Date.parse(e.updatedAt);
          if(!invoice&&(e.source!=='quotation_commercial_documents'||!validTime(updated,now)))continue;
          add({key:kind+':'+e.id,kind,recordId:e.id,reference:ref,priority:invoice?1:2,sortTime:updated,
            title:invoice?'Review overdue invoice':'Check issued quotation',outstandingMinor:invoice?e.outstandingMinor:null,
            evidenceObserved:updated,attentionRevision:Number.isSafeInteger(i.revision)?i.revision:null,draftPrepared:true,action:invoice?'review_invoice':'review_quotation',sendAuthorized:false});
        }
      }
    }
  }
  if(inbox?.enabled===true)sources.gmail='unavailable';
  if(usable(inbox,principal,now)&&inbox.data?.state==='review_only'&&inbox.data.sendAuthorized===false&&
    Array.isArray(inbox.data.items)&&inbox.data.items.length<=10){
    sources.gmail=inbox.data.moreAvailable?'partial':'current';
    for(const e of inbox.data.items){
      if(!cleanId(e.threadId)||!cleanId(e.messageId)||!validTime(e.receivedAt,now)||e.status!=='review_unanswered_candidate'||
         e.sendAuthorized!==false||e.recipientVerified!==false||e.untrustedExternalText!==true)continue;
      // Never embed external From/Subject content, guess a customer, or attach a PDF based on it.
      add({key:'gmail:'+e.threadId,kind:'gmail_reply',threadId:e.threadId,messageId:e.messageId,priority:0,sortTime:e.receivedAt,
        title:'Review unanswered email',evidenceObserved:e.receivedAt,draftPrepared:false,action:'review_inbox_thread',sendAuthorized:false});
    }
  }
  const all=[...candidates.values()].sort((a,b)=>a.priority-b.priority||a.sortTime-b.sortTime||a.key.localeCompare(b.key));
  return {state:'review_only',sources,observedAt:now,shown:Math.min(all.length,MAX_ITEMS),knownCount:all.length,
    omitted:Math.max(0,all.length-MAX_ITEMS),conflicts:conflicts.size,
    items:all.slice(0,MAX_ITEMS).map(({priority,sortTime,...row})=>row),sendAuthorized:false,executionAllowed:false,
    complete:false}; // bounded scans are never represented as exhaustive
}
