import {createKikiSalesConversion} from './kiki-sales-conversion.js';
import {validDate} from './delivery-installation-reminders.js';

// Unmounted owner review. Job-specific available cash is confirmed by the
// owner, not inferred from invoice allocations or a bank balance. No action.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const ref=x=>typeof x==='string'&&x.length>0&&x.length<=120&&!/[\u0000-\u001f\u007f-\u009f]/.test(x);
const amount=x=>Number.isSafeInteger(x)&&x>=0;
const plus=(a,b)=>{const n=a+b;if(!Number.isSafeInteger(n))throw Error('funding_overflow');return n};
const days=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const safe=(state,data={})=>({state,...data,readOnly:true,executionAllowed:false,cashReserved:false,paymentAuthorized:false,orderAuthorized:false,sendAuthorized:false});
const categories=new Set(['materials','labour','subcontractors','transport','delivery','installation','equipment_hire','other']);
const commercialStates=new Set(['accepted_invoice_link_needed','invoice_draft','deposit_terms_review','deposit_awaiting_allocation','deposit_partially_allocated','deposit_covered_balance_open','balance_open_no_deposit_required','paid_fulfilment_review','paid_and_fulfilment_recorded']);
export function createKikiJobFundingReview({env,loadOwnerSelection,businessClock,now=Date.now,privatePilotEnabled=false}={}){
 if(!env?.DB||typeof loadOwnerSelection!=='function'||typeof businessClock!=='function')throw Error('funding_configuration_required');
 const first=(sql,...args)=>env.DB.prepare(sql).bind(...args).first();
 async function owner(p){
  if(privatePilotEnabled!==true||env.QUOTATION_COMMERCIAL_ENABLED!=='true'||p?.role!=='owner'||!id(p.id)||!id(p.tenantId))throw Error('funding_owner_required');
  if((await first("SELECT 1 AS active FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active'",p.tenantId,p.id))?.active!==1)throw Error('funding_owner_required');
  if(await first("SELECT id FROM deletion_requests WHERE tenant_id=? AND status IN ('approved','processing','failed','blocked') LIMIT 1",p.tenantId))throw Error('funding_unavailable');
  return {tenantId:p.tenantId,ownerId:p.id};
 }
 const scoped=(x,p)=>x?.tenantId===p.tenantId&&x.ownerId===p.ownerId;
 const bound=(x,s)=>scoped(x,s)&&x.quoteId===s.quoteId&&x.quoteRevision===s.quoteRevision&&x.jobReference===s.jobReference;
 function valid(s,scope,selectionId,t,today){
  return s&&scoped(s,scope)&&s.id===selectionId&&s.ownerSelected===true&&id(s.quoteId)&&Number.isSafeInteger(s.quoteRevision)&&s.quoteRevision>0&&ref(s.jobReference)&&s.jobMappingConfirmed===true&&s.asOf===today&&s.currency==='BWP'&&Number.isSafeInteger(s.expiresAt)&&s.expiresAt>t&&s.expiresAt-t<=1800000&&Number.isSafeInteger(s.confirmedAt)&&s.confirmedAt>0&&s.confirmedAt<=t&&t-s.confirmedAt<=86400000&&s.jobCashConfirmed===true&&amount(s.jobCashMinor)&&s.remainingCostsConfirmed===true&&s.distinctCostsConfirmed===true&&Array.isArray(s.costs)&&s.costs.length<=50&&scoped(s.cohort,scope)&&Array.isArray(s.cohort.enquiries)&&s.cohort.enquiries.length===1&&s.cohort.enquiries[0]?.quoteId===s.quoteId&&s.cohort.enquiries[0]?.quoteRevision===s.quoteRevision;
 }
 async function observe(p,s,today){
  let commercial;
  try{
   const review= createKikiSalesConversion({env,privatePilotEnabled,now,businessClock,loadOwnerCohort:async()=>structuredClone(s.cohort)});
   const sales=await review(p,s.cohort.id);
   commercial=sales.state==='sales_conversion_review'&&sales.verifiedRows===1?sales.items[0]:null;
  }catch{return {state:'commercial_review_required'}}
  if(!commercial||commercial.customerAcceptance!=='accepted'||commercial.quoteId!==s.quoteId||commercial.quoteRevision!==s.quoteRevision||!commercialStates.has(commercial.status))return {state:'commercial_review_required'};
  const costIds=new Set(),billIds=new Set(),costs=[];
  try{
   for(const c of s.costs){
    if(!bound(c,s)||!id(c.id)||costIds.has(c.id)||c.ownerConfirmed!==true)return {state:'cost_review_required'};
    costIds.add(c.id);
    if(c.kind==='payable'){
     if(!id(c.payableId)||billIds.has(c.payableId)||c.wholePayableForJobConfirmed!==true||c.amountMinor!=null||c.dueOn!=null)return {state:'cost_review_required'};
     billIds.add(c.payableId);
     const bill=await first("SELECT p.id,p.tenant_id,p.currency,p.status,p.total_minor,p.due_on,p.supplier_id,COALESCE((SELECT SUM(CASE WHEN a.entry_type='apply' THEN a.amount_minor ELSE -a.amount_minor END) FROM finance_payable_allocations a WHERE a.tenant_id=p.tenant_id AND a.payable_id=p.id),0) AS allocated_minor FROM finance_payables p JOIN finance_suppliers f ON f.tenant_id=p.tenant_id AND f.id=p.supplier_id WHERE p.tenant_id=? AND p.id=?",s.tenantId,c.payableId);
     if(!bill||bill.tenant_id!==s.tenantId||bill.currency!=='BWP'||bill.status!=='open'||!amount(bill.total_minor)||bill.total_minor===0||!amount(bill.allocated_minor)||bill.allocated_minor>bill.total_minor||!validDate(bill.due_on))return {state:'cost_review_required'};
     costs.push({id:c.id,kind:c.kind,dueOn:bill.due_on,remainingMinor:bill.total_minor-bill.allocated_minor,bill});
    }else if(c.kind==='planned'){
     if(c.payableId!=null||c.notInRecordedPayables!==true||!amount(c.amountMinor)||c.amountMinor===0||!validDate(c.dueOn)||!categories.has(c.category))return {state:'cost_review_required'};
     costs.push({id:c.id,kind:c.kind,dueOn:c.dueOn,remainingMinor:c.amountMinor,category:c.category});
    }else return {state:'cost_review_required'};
   }
  }catch{return {state:'source_unavailable'};}
  return {state:'ready',commercial,costs};
 }
 return async function review(p,selectionId){
  const scope=await owner(p);if(!id(selectionId))throw Error('funding_selection_required');
  const t=now(),today=businessClock(new Date(t)).date;
  if(!Number.isSafeInteger(t)||!validDate(today))throw Error('funding_date_invalid');
  const s=structuredClone(await loadOwnerSelection({...scope,selectionId}));
  if(!valid(s,scope,selectionId,t,today))return safe('selection_review_required');
  const r=await observe(p,s,today);
  if(r.state!=='ready')return safe(r.state);
  const current=await loadOwnerSelection({...scope,selectionId}),fresh=await observe(p,s,today);
  if(!same(current,s)||!same(r,fresh)||!valid(current,scope,selectionId,now(),today)||businessClock(new Date(now())).date!==today)return safe('refresh_required');
  await owner(p);
  const sale=r.commercial,through=days(today,30),expect=s.expectedDeposit;
  const hasExpected=bound(expect,s)&&expect.ownerConfirmed===true&&id(sale.invoiceId)&&expect.invoiceId===sale.invoiceId&&amount(sale.depositRemainingMinor)&&expect.depositRemainingMinor===sale.depositRemainingMinor&&amount(expect.amountMinor)&&expect.amountMinor>0&&expect.amountMinor<=sale.depositRemainingMinor&&validDate(expect.dueOn)&&expect.dueOn>=today&&expect.dueOn<=through;
  try{
   const byDate=new Map();
   function add(d,k,n){const row=byDate.get(d)??{date:d,costsMinor:0,conditionalReceiptMinor:0};row[k]=plus(row[k],n);byDate.set(d,row);}
   let total=0,outside=0;
   for(const c of r.costs){
    if(c.remainingMinor===0)continue;
    if(c.dueOn>through){outside++;continue;}
    total=plus(total,c.remainingMinor);add(c.dueOn<today?today:c.dueOn,'costsMinor',c.remainingMinor);
   }
   if(hasExpected)add(expect.dueOn,'conditionalReceiptMinor',expect.amountMinor);
   let conservative=s.jobCashMinor,conditional=s.jobCashMinor,peak=0,conditionalPeak=0,firstGap=null,conditionalGap=null;
   const timeline=[...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date)).map(row=>{
    conservative=plus(conservative,-row.costsMinor);
    if(conservative<0){firstGap??=row.date;peak=Math.max(peak,-conservative);}
    // A date is not a time. On a shared date, outflow precedes a possible
    // receipt, so a same-day cash gap cannot be hidden by future collections.
    conditional=plus(conditional,-row.costsMinor);
    const before=conditional;
    if(hasExpected&&before<0){conditionalGap??=row.date;conditionalPeak=Math.max(conditionalPeak,-before);}
    conditional=plus(conditional,row.conditionalReceiptMinor);
    return {...row,conditionalReceiptMinor:hasExpected?row.conditionalReceiptMinor:null,conservativeClosingMinor:conservative,conditionalBeforeReceiptsMinor:hasExpected?before:null,conditionalClosingMinor:hasExpected?conditional:null};
   });
   return safe('job_funding_review',{asOf:today,throughDate:through,currency:'BWP',jobReference:s.jobReference,quoteId:s.quoteId,quoteRevision:s.quoteRevision,commercialStatus:sale.status,invoiceId:sale.invoiceId??null,recordedAllocatedMinor:sale.recordedAllocatedMinor??null,depositRemainingMinor:sale.depositRemainingMinor??null,jobCashMinor:s.jobCashMinor,cashAuthority:'owner_confirmed_available_for_job_not_bank_verified',totalRemainingCostsMinor:total,outsideHorizonCount:outside,conditionalAvailable:hasExpected,firstConservativeShortfallDate:firstGap,firstConditionalShortfallDate:hasExpected?conditionalGap:null,peakConservativeShortfallMinor:peak,peakConditionalShortfallMinor:hasExpected?conditionalPeak:null,timeline,coverage:'one_owner_selected_job_confirmed_remaining_costs_only',recommendation:firstGap?'Review funding, collection date or supplier terms before committing to work.':'No gap in the selected conservative scenario; not a company cash or job clearance.',assumptions:['Recorded customer allocations are evidence only, not added to confirmed available cash.','Only a separately owner-confirmed expected deposit on the linked invoice is conditional income.','Same-day costs precede uncertain receipts; no supplier payment or deposit collection is scheduled.']});
  }catch{return safe('source_unavailable');}
 }
}
