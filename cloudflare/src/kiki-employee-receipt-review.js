import {normalizeDailyReport,reportDate} from '../../public/js/employee-daily-report-model.mjs';
import {projectInvoiceLifecycle} from '../../server/essentials-invoice-lifecycle.mjs';
// Reuse existing daily employee receipt/expense lines. No upload, OCR, image
// storage, platform-billing POP reuse, new schema, Finance write or payment.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,90}$/.test(x),integer=x=>Number.isSafeInteger(x),positive=x=>integer(x)&&x>0;
const safeRef=x=>typeof x==='string'&&x.length>=3&&x.length<=160&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e]/.test(x);
const methodType={cash:'cash',bank:'bank',mobile:'mobile_money'};
const offset=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
const safe=(state,data={})=>({state,...data,postedToFinance:false,bankFundsConfirmed:false,paymentConfirmed:false,allocationAuthorized:false,externalSendAuthorized:false});
const hash=async x=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(x)))),b=>b.toString(16).padStart(2,'0')).join('');
export function createKikiEmployeeReceiptReview({env,loadOwnerSelection,businessClock,now=Date.now,privatePilotEnabled=false}={}){
 if(!env?.DB||typeof loadOwnerSelection!=='function'||typeof businessClock!=='function')throw Error('receipt_review_configuration_required');
 const first=(q,...a)=>env.DB.prepare(q).bind(...a).first(),all=async(q,...a)=>(await env.DB.prepare(q).bind(...a).all()).results??[];
 async function owner(p){
  if(privatePilotEnabled!==true||env.THEBE_EMPLOYEE_CASH_ENABLED!=='true'||env.THEBE_EMPLOYEE_DAILY_REPORTS_ENABLED!=='true'||p?.role!=='owner'||!id(p.id)||!id(p.tenantId))throw Error('receipt_review_owner_required');
  if((await first("SELECT 1 AS active FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active'",p.tenantId,p.id))?.active!==1)throw Error('receipt_review_owner_required');
  return {tenantId:p.tenantId,ownerId:p.id};
 }
 async function report(s,reportId){
  const row=await first("SELECT id,tenant_id,employee_id,location_id,report_date,revision,status,payload_json,warnings_json,counted_minor,expected_minor FROM employee_daily_cash_reports WHERE tenant_id=? AND id=?",s.tenantId,reportId);
  if(!row||row.tenant_id!==s.tenantId)return null;
  const payload=normalizeDailyReport(JSON.parse(row.payload_json));
  if(payload.reportDate!==row.report_date||payload.locationId!==row.location_id||payload.countedMinor!==row.counted_minor)throw Error('receipt_report_integrity');
  return {row,payload,warnings:JSON.parse(row.warnings_json)};
 }
 const sourceVersion=async s=>(await first("SELECT version FROM employee_daily_cash_state WHERE tenant_id=?",s.tenantId))?.version??0;
 async function reviewReceipt(p,selectionId){
  const scope=await owner(p);if(!id(selectionId))throw Error('receipt_selection_required');
  const t=now(),sel=structuredClone(await loadOwnerSelection({...scope,selectionId}));
  if(!sel||sel.tenantId!==scope.tenantId||sel.ownerId!==scope.ownerId||sel.id!==selectionId||sel.ownerSelected!==true||!id(sel.reportId)||!id(sel.entryId)||!positive(sel.reportRevision)||!positive(sel.expiresAt)||sel.expiresAt<=t)throw Error('receipt_selection_required');
  const version=await sourceVersion(scope),r=await report(scope,sel.reportId);
  if(!r||r.row.revision!==sel.reportRevision)return safe('refresh_required');
  const line=r.payload.entries.find(x=>x.id===sel.entryId);
  if(!line)return safe('receipt_not_found');
  const evidence={reportId:r.row.id,reportRevision:r.row.revision,reportDate:r.row.report_date,entryId:line.id,kind:line.kind,amountMinor:line.amountMinor,method:line.method,jobReference:line.jobReference,reference:line.reference};
  // Employee report approval does not settle a customer invoice or post Finance.
  if(r.row.status!=='approved')return safe('owner_report_review_required',{evidence});
  if(r.row.counted_minor!==r.row.expected_minor)return safe('cash_variance_review_required',{evidence,varianceMinor:r.row.counted_minor-r.row.expected_minor});
  if(line.kind==='handover')return safe('internal_cash_handover_review',{evidence});
  if(line.kind==='expense'&&line.paidBy==='personal'){
   const reimbursement=await first("SELECT id,amount_minor,paid_on FROM employee_daily_reimbursements WHERE tenant_id=? AND report_id=? AND expense_id=?",scope.tenantId,r.row.id,line.id);
   return safe(reimbursement?'reimbursement_recorded_review':'reimbursement_needed_review',{evidence,reimbursementId:reimbursement?.id??null});
  }
  if(!safeRef(line.reference))return safe('payment_reference_required',{evidence});
  // Existing report warnings plus a current bounded look-back/reference check.
  const duplicate=await first("SELECT COUNT(*) n FROM employee_daily_cash_reports r, json_each(r.payload_json,'$.entries') e WHERE r.tenant_id=? AND r.report_date BETWEEN ? AND ? AND UPPER(TRIM(COALESCE(json_extract(e.value,'$.reference'),'')))=UPPER(?) AND NOT(r.id=? AND json_extract(e.value,'$.id')=?)",scope.tenantId,offset(r.row.report_date,-31),offset(r.row.report_date,31),line.reference,r.row.id,line.id);
  const legacy=await first("SELECT COUNT(*) n FROM employee_cash_entries WHERE tenant_id=? AND occurred_on BETWEEN ? AND ? AND UPPER(TRIM(receipt_reference))=UPPER(?)",scope.tenantId,offset(r.row.report_date,-31),offset(r.row.report_date,31),line.reference);
  if(!Array.isArray(r.warnings)||r.warnings.some(x=>['duplicate_reference','possible_duplicate_transaction'].includes(x))||duplicate?.n>0||legacy?.n>0)return safe('duplicate_evidence_review',{evidence});
  if(!id(sel.accountId))return safe('finance_account_selection_required',{evidence});
  const debit=line.kind==='expense',signed=debit?-line.amountMinor:line.amountMinor;
  async function matches(){
   return all("SELECT t.id,t.tenant_id,t.account_id,t.posted_on,t.amount_minor,t.reference,t.source_type,t.source_fingerprint,COALESCE((SELECT SUM(CASE WHEN a.entry_type='apply' THEN a.amount_minor ELSE -a.amount_minor END) FROM finance_invoice_allocations a WHERE a.tenant_id=t.tenant_id AND a.transaction_id=t.id),0) invoice_allocated,COALESCE((SELECT SUM(CASE WHEN a.entry_type='apply' THEN a.amount_minor ELSE -a.amount_minor END) FROM finance_payable_allocations a WHERE a.tenant_id=t.tenant_id AND a.transaction_id=t.id),0) payable_allocated FROM finance_transactions t JOIN finance_accounts a ON a.tenant_id=t.tenant_id AND a.id=t.account_id JOIN finance_import_batches b ON b.tenant_id=t.tenant_id AND b.id=t.import_batch_id AND b.account_id=t.account_id WHERE t.tenant_id=? AND t.account_id=? AND t.currency='BWP' AND a.status='active' AND a.account_type=? AND b.status='completed' AND t.posted_on=? AND t.reference=? AND t.amount_minor=? LIMIT 2",scope.tenantId,sel.accountId,methodType[line.method],r.row.report_date,line.reference,signed);
  }
  const txs=await matches();if(txs.length===0)return safe('awaiting_matching_ledger_entry',{evidence,message:'Employee-reported evidence is not confirmed cash or payment.'});if(txs.length!==1)return safe('ambiguous_ledger_match',{evidence});
  const tx=txs[0],allocated=debit?tx.payable_allocated:tx.invoice_allocated,wrong=debit?tx.invoice_allocated:tx.payable_allocated;
  if(!id(tx.id)||!integer(allocated)||allocated<0||allocated>line.amountMinor||wrong!==0)return safe('ledger_allocation_review',{evidence});
  if(allocated!==0)return safe('previous_allocation_review',{evidence,transactionId:tx.id,allocatedMinor:allocated});
  if(!id(sel.targetId)||sel.targetKind!==(debit?'payable':'invoice')||sel.targetOwnerConfirmed!==true)return safe('select_invoice_or_payable',{evidence,transactionId:tx.id,ledgerMatchFound:true});
  // Target must be owner-confirmed and match the employee's exact job/reference
  // when present; unknown job IDs, quotes and supplier receipts require explicit mapping.
  async function target(){
   if(debit)return first("SELECT q.id,q.tenant_id,q.supplier_id AS party_id,q.payable_number AS number,q.status,q.currency,q.total_minor,q.due_on,COALESCE((SELECT SUM(CASE WHEN a.entry_type='apply' THEN a.amount_minor ELSE -a.amount_minor END) FROM finance_payable_allocations a WHERE a.tenant_id=q.tenant_id AND a.payable_id=q.id),0) allocated FROM finance_payables q JOIN finance_suppliers f ON f.tenant_id=q.tenant_id AND f.id=q.supplier_id AND f.status='active' WHERE q.tenant_id=? AND q.id=?",scope.tenantId,sel.targetId);
   return first("SELECT q.id,q.tenant_id,q.customer_id AS party_id,q.invoice_number AS number,q.status,q.currency,q.total_minor,q.due_on,COALESCE((SELECT SUM(CASE WHEN a.entry_type='apply' THEN a.amount_minor ELSE -a.amount_minor END) FROM finance_invoice_allocations a WHERE a.tenant_id=q.tenant_id AND a.invoice_id=q.id),0) allocated FROM finance_invoices q JOIN finance_customers f ON f.tenant_id=q.tenant_id AND f.id=q.customer_id AND f.status='active' WHERE q.tenant_id=? AND q.id=?",scope.tenantId,sel.targetId);
  }
  const dst=await target();
  if(!dst||dst.tenant_id!==scope.tenantId||!id(sel.targetPartyId)||dst.party_id!==sel.targetPartyId||dst.currency!=='BWP'||!positive(dst.total_minor)||!integer(dst.allocated)||dst.allocated<0||dst.allocated>dst.total_minor||(debit?dst.status!=='open':dst.status!=='issued'))return safe('target_review_required',{evidence,transactionId:tx.id});
  if(line.jobReference&&line.jobReference!==dst.number&&sel.explicitJobReferenceMapping!==line.jobReference)return safe('confirm_job_reference_mapping',{evidence,transactionId:tx.id});
  let outstanding;
  if(debit)outstanding=dst.total_minor-dst.allocated;
  else outstanding=projectInvoiceLifecycle({tenantId:scope.tenantId,asOf:businessClock(new Date(t)).date,invoice:{tenantId:dst.tenant_id,currency:dst.currency,status:dst.status,totalMinor:dst.total_minor,allocatedMinor:dst.allocated,dueDate:dst.due_on}}).outstandingMinor;
  if(outstanding<line.amountMinor)return safe('balance_or_split_review',{evidence,transactionId:tx.id,outstandingMinor:outstanding});
  // Reread exact report, transaction, target, tenant report-state and selection.
  const fresh=await report(scope,sel.reportId),newTx=await matches(),newTarget=await target();
  await owner(p);
  if(!fresh||fresh.row.revision!==r.row.revision||fresh.row.payload_json!==r.row.payload_json||fresh.row.status!==r.row.status||await sourceVersion(scope)!==version||
     JSON.stringify(newTx)!==JSON.stringify(txs)||JSON.stringify(newTarget)!==JSON.stringify(dst)||JSON.stringify(sel)!==JSON.stringify(await loadOwnerSelection({...scope,selectionId})))return safe('refresh_required');
  const proof={...scope,selectionId,sourceVersion:version,evidence,ledgerTransaction:{id:tx.id,sourceFingerprint:tx.source_fingerprint,sourceType:tx.source_type},targetKind:sel.targetKind,targetId:dst.id,targetNumber:dst.number,partyId:dst.party_id,outstandingMinor:outstanding,proposedAllocationMinor:line.amountMinor};
  return safe('reconciliation_review_ready',{evidence,ledgerMatchFound:true,transactionId:tx.id,targetId:dst.id,targetNumber:dst.number,outstandingMinor:outstanding,proposedAllocationMinor:line.amountMinor,reviewDigest:await hash(proof),message:'Exact recorded ledger match; owner must independently verify funds before allocating. Existing Finance approval flow is unchanged.'});
 }
 // Bounded proactive owner inbox from the existing report table. One SQL
 // scan and exact ledger candidate counts; never a financial posting or approval.
 async function dailyReview(p,{date}={}){
  const scope=await owner(p);if(!reportDate(date)||date>businessClock(new Date(now())).date)throw Error('receipt_review_invalid_date');
  const version=await sourceVersion(scope);
  const candidates=await all(`WITH recorded AS (
   SELECT r.id AS report_id,r.revision,r.status,r.counted_minor,r.expected_minor,r.warnings_json,r.report_date,
    json_extract(j.value,'$.id') AS entry_id,json_extract(j.value,'$.kind') AS kind,json_extract(j.value,'$.method') AS method,
    json_extract(j.value,'$.paidBy') AS paid_by,json_extract(j.value,'$.amountMinor') AS amount_minor,
    json_extract(j.value,'$.reference') AS reference,json_extract(j.value,'$.jobReference') AS job_reference
   FROM employee_daily_cash_reports r,json_each(r.payload_json,'$.entries') j
   WHERE r.tenant_id=? AND r.report_date=? AND json_extract(j.value,'$.kind') IN ('receipt','expense')
  ), bounded AS (SELECT * FROM recorded ORDER BY report_id,entry_id LIMIT 101)
  SELECT b.*,(SELECT COUNT(*) FROM finance_transactions t JOIN finance_accounts a ON a.tenant_id=t.tenant_id AND a.id=t.account_id JOIN finance_import_batches ib ON ib.tenant_id=t.tenant_id AND ib.id=t.import_batch_id AND ib.account_id=t.account_id
   WHERE t.tenant_id=? AND t.posted_on=b.report_date AND t.reference=b.reference AND t.currency='BWP' AND t.amount_minor=CASE b.kind WHEN 'receipt' THEN b.amount_minor ELSE -b.amount_minor END
   AND a.status='active' AND ib.status='completed' AND a.account_type=CASE b.method WHEN 'bank' THEN 'bank' WHEN 'mobile' THEN 'mobile_money' WHEN 'cash' THEN 'cash' END) matches
   ,(SELECT COUNT(*) FROM recorded d WHERE UPPER(TRIM(d.reference))=UPPER(TRIM(b.reference))) duplicate_on_day,
   (SELECT COUNT(*) FROM finance_transactions t JOIN finance_accounts a ON a.tenant_id=t.tenant_id AND a.id=t.account_id JOIN finance_import_batches ib ON ib.tenant_id=t.tenant_id AND ib.id=t.import_batch_id AND ib.account_id=t.account_id
   WHERE t.tenant_id=? AND t.posted_on=b.report_date AND t.reference=b.reference AND t.currency='BWP' AND t.amount_minor=CASE b.kind WHEN 'receipt' THEN b.amount_minor ELSE -b.amount_minor END
   AND a.status='active' AND ib.status='completed' AND a.account_type=CASE b.method WHEN 'bank' THEN 'bank' WHEN 'mobile' THEN 'mobile_money' WHEN 'cash' THEN 'cash' END
   AND (COALESCE((SELECT SUM(CASE WHEN ia.entry_type='apply' THEN ia.amount_minor ELSE -ia.amount_minor END) FROM finance_invoice_allocations ia WHERE ia.tenant_id=t.tenant_id AND ia.transaction_id=t.id),0)>0
   OR COALESCE((SELECT SUM(CASE WHEN pa.entry_type='apply' THEN pa.amount_minor ELSE -pa.amount_minor END) FROM finance_payable_allocations pa WHERE pa.tenant_id=t.tenant_id AND pa.transaction_id=t.id),0)>0)) allocated_matches
  FROM bounded b ORDER BY report_id,entry_id`,scope.tenantId,date,scope.tenantId,scope.tenantId);
  const items=candidates.slice(0,100).map(r=>{
   let status='review_match_candidate';const warnings=JSON.parse(r.warnings_json);
   if(r.status!=='approved')status='owner_report_review_required';
   else if(r.counted_minor!==r.expected_minor)status='cash_variance_review_required';
   else if(r.kind==='expense'&&r.paid_by==='personal')status='reimbursement_review';
   else if(!safeRef(r.reference)||!positive(r.amount_minor))status='payment_reference_or_amount_required';
   else if(!Array.isArray(warnings)||r.duplicate_on_day>1||warnings.some(x=>['duplicate_reference','possible_duplicate_transaction'].includes(x)))status='duplicate_evidence_review';
   else if(r.matches===0)status='awaiting_matching_ledger_entry';
   else if(r.matches!==1)status='ambiguous_ledger_match';
   else if(r.allocated_matches>0)status='previous_allocation_review';
   return {reportId:r.report_id,reportRevision:r.revision,entryId:r.entry_id,kind:r.kind,method:r.method,amountMinor:r.amount_minor,status,bankFundsConfirmed:false};
  });
  await owner(p);if(await sourceVersion(scope)!==version)return safe('refresh_required');
  return safe('daily_receipt_review',{date,items,partial:candidates.length>100,complete:false,exactLedgerMatchIsNotPaymentConfirmation:true});
 }
 return {reviewReceipt,dailyReview};
}
