import {validateQuotationCustomPage} from '../../public/js/quotation-customizable-page-model.mjs';
import {projectInvoiceLifecycle} from '../../server/essentials-invoice-lifecycle.mjs';
import {previewInvoicePayments} from '../../server/essentials-payment-schedule.mjs';
import {validDate,readDeliveryScheduleRows,parseReportSchedules} from './delivery-installation-reminders.js';

// Unmounted review only. The host must supply an explicitly selected, verified
// owner-confirmed cohort of enquiry references and exact quotation/customer links.
// No new CRM or pipeline storage, message-provider access, issuance or allocation.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const ref=x=>typeof x==='string'&&x.length>0&&x.length<=180&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e]/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const day=x=>Math.floor(x/86400000);
const MAX=50;
const safe=(state,out={})=>({state,...out,sendAuthorized:false,issueAuthorized:false,allocationAuthorized:false,paymentConfirmed:false,executionAllowed:false,complete:false});
const stage=(status,action,extra={})=>({status,action,...extra});
export function createKikiSalesConversion({env,loadOwnerCohort,businessClock,now=Date.now,privatePilotEnabled=false}={}){
 if(!env?.DB||typeof loadOwnerCohort!=='function'||typeof businessClock!=='function')throw Error('sales_conversion_configuration_required');
 const first=(sql,...args)=>env.DB.prepare(sql).bind(...args).first();
 async function owner(p){
  if(privatePilotEnabled!==true||env.QUOTATION_COMMERCIAL_ENABLED!=='true'||p?.role!=='owner'||!id(p.id)||!id(p.tenantId))throw Error('sales_conversion_owner_required');
  if((await first("SELECT 1 AS active FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active'",p.tenantId,p.id))?.active!==1)throw Error('sales_conversion_owner_required');
  if(await first("SELECT id FROM deletion_requests WHERE tenant_id=? AND status IN ('approved','processing','failed','blocked') LIMIT 1",p.tenantId))throw Error('sales_conversion_unavailable');
  return {tenantId:p.tenantId,ownerId:p.id};
 }
 function cohortValid(c,scope,cohortId,t){
  return c&&c.id===cohortId&&c.tenantId===scope.tenantId&&c.ownerId===scope.ownerId&&c.ownerSelected===true&&pos(c.expiresAt)&&c.expiresAt>t&&c.expiresAt-t<=1800000&&pos(c.startAt)&&pos(c.endAt)&&c.startAt<=c.endAt&&c.endAt<=t&&day(c.endAt-c.startAt)<=90&&Array.isArray(c.enquiries)&&c.enquiries.length<=MAX;
 }
 function validEnquiry(e,scope,c){
  return e?.tenantId===scope.tenantId&&e.ownerId===scope.ownerId&&id(e.id)&&id(e.customerId)&&e.ownerConfirmedEnquiry===true&&['whatsapp','email','phone','walk_in','other'].includes(e.channel)&&ref(e.sourceReference)&&pos(e.receivedAt)&&e.receivedAt>=c.startAt&&e.receivedAt<=c.endAt;
 }
 function scheduleSnapshot(rows,link){
  // readDeliveryScheduleRows returns newest first. No guessed job/customer link.
  for(const r of rows){
   if(r.employee_id!==link.employeeId||r.location_id!==link.locationId)continue;
   const j=parseReportSchedules(r.kpi_json).find(x=>x.jobReference.toLocaleLowerCase('en')===link.jobReference.toLocaleLowerCase('en')&&x.jobType===link.jobType);
   if(j)return {reportId:r.id,updatedAt:r.updated_at,job:j};
  }
  return null;
 }
 async function observe(scope,c,asOf,t){
  const seen=new Set(),duplicates=new Set(),refs=new Set(),duplicateRefs=new Set(),quotes=new Set(),duplicateQuotes=new Set();
  for(const e of c.enquiries){
   if(!validEnquiry(e,scope,c))continue;
   if(seen.has(e.id))duplicates.add(e.id);seen.add(e.id);
   const k=JSON.stringify([e.channel,e.sourceReference]);if(refs.has(k))duplicateRefs.add(k);refs.add(k);
   if(id(e.quoteId)){if(quotes.has(e.quoteId))duplicateQuotes.add(e.quoteId);quotes.add(e.quoteId);}
  }
  const rows=[],proof=[],bad=new Set();let invalid=0;
  let schedules=null;
  if(c.enquiries.some(e=>validEnquiry(e,scope,c)&&Array.isArray(e.fulfilmentLinks)&&e.fulfilmentLinks.length>0)&&env.THEBE_EMPLOYEE_DAILY_REPORTS_ENABLED==='true'){
   schedules=await readDeliveryScheduleRows(env,{tenantId:scope.tenantId,today:asOf});
  }
  for(const e of c.enquiries){
   if(!validEnquiry(e,scope,c)){invalid++;continue;}
   if(duplicates.has(e.id)||duplicateRefs.has(JSON.stringify([e.channel,e.sourceReference]))||duplicateQuotes.has(e.quoteId)){
    bad.add(e.id);continue;
   }
   const customer=await first("SELECT id,status FROM finance_customers WHERE tenant_id=? AND id=? AND status='active'",scope.tenantId,e.customerId);
   if(!customer){invalid++;continue;}
   // Customer data is scoped; no names, phone numbers, message text or addresses
   // are returned. An existing message reference is owner-classified, not AI-
   // inferred enquiry intent. Even absence of a quote link is not proof none exists.
   const enquiryDate=businessClock(new Date(e.receivedAt)).date;
   if(!validDate(enquiryDate)||enquiryDate>asOf){invalid++;continue;}
   const info={enquiryId:e.id,customerId:e.customerId,channel:e.channel,enquiryAgeDays:Math.max(0,day(Date.parse(asOf))-day(Date.parse(enquiryDate))),source:'owner_confirmed_enquiry'};
   let result,record={customer};
   if(e.quoteId==null){
    result=stage('enquiry_quote_link_needed','Find or prepare quotation; do not assume none exists.');
   }else{
    if(!id(e.quoteId)||!pos(e.quoteRevision)||e.quoteCustomerBindingConfirmed!==true||e.quoteCustomerId!==e.customerId){invalid++;continue;}
    const q=await first("SELECT id,tenant_id,kind,status,revision,number,total_minor,document_json,schedule_json,updated_at FROM quotation_commercial_documents WHERE tenant_id=? AND id=? AND kind='quote'",scope.tenantId,e.quoteId);
    if(!q||q.tenant_id!==scope.tenantId||q.revision!==e.quoteRevision){invalid++;continue;}
    record.q=q;
    const qdoc=JSON.parse(q.document_json),qv=validateQuotationCustomPage(qdoc);
    if(qv.totalCents!==q.total_minor||(q.status==='issued'&&qdoc.quoteNumber!==q.number)||!['issued','draft'].includes(q.status)){invalid++;continue;}
    info.quoteId=q.id;info.quoteRevision=q.revision;info.quoteNumber=q.number;info.quoteStatus=q.status;info.quotedMinor=q.total_minor;
    const acceptanceBound=e.acceptanceQuoteId===q.id&&e.acceptanceQuoteRevision===q.revision&&e.acceptanceOwnerConfirmed===true;
    const accept=q.status==='issued'&&acceptanceBound&&['accepted','declined'].includes(e.acceptanceState)?e.acceptanceState:'unknown';
    info.customerAcceptance=accept;
    const converted=await first("SELECT id,tenant_id,status,revision,number,source_quote_id,finance_customer_id,finance_invoice_id,total_minor,schedule_json,due_on FROM quotation_commercial_documents WHERE tenant_id=? AND kind='invoice' AND source_quote_id=?",scope.tenantId,q.id);
    record.converted=converted??null;
    if(q.status==='draft'){
     result=converted||accept!=='unknown'?stage('commercial_conflict_review','Review inconsistent draft/acceptance evidence.'):stage('quotation_draft','Review and issue only through existing approval.');
    }else if(accept==='declined'){
     result=converted?stage('commercial_conflict_review','Declined quote has linked invoice; check records.'):stage('customer_declined','Owner-confirmed declined quotation; do not send automatic reminders.');
    }else if(converted&&converted.finance_customer_id!==e.customerId){
     result=stage('commercial_conflict_review','Linked invoice customer differs from confirmed enquiry.');
    }else if(accept!=='accepted'){
     result=stage('acceptance_unconfirmed','Review customer response; issuance or conversion alone is not acceptance.',{linkedInvoiceRecorded:!!converted});
    }else if(!converted){
     result=stage('accepted_invoice_link_needed','Review accepted quote for invoice conversion; no payment claim.');
    }else if(converted.status==='draft'){
     result=stage('invoice_draft','Review draft invoice through existing approval.');
    }else if(converted.status==='issued'&&id(converted.finance_invoice_id)){
     const inv=await first("SELECT i.id,i.tenant_id,i.customer_id,i.status,i.currency,i.total_minor,i.invoice_number,i.due_on,COALESCE((SELECT SUM(CASE WHEN a.entry_type='apply' THEN a.amount_minor ELSE -a.amount_minor END) FROM finance_invoice_allocations a WHERE a.tenant_id=i.tenant_id AND a.invoice_id=i.id),0) AS allocated_minor FROM finance_invoices i WHERE i.tenant_id=? AND i.id=?",scope.tenantId,converted.finance_invoice_id);
     record.inv=inv??null;
     if(!inv||inv.customer_id!==e.customerId||inv.tenant_id!==scope.tenantId||inv.invoice_number!==converted.number||inv.total_minor!==converted.total_minor||inv.due_on!==converted.due_on||converted.total_minor!==q.total_minor){
      result=stage('finance_link_review','Exact Finance linkage or amount requires review.');
     }else{
      const life=projectInvoiceLifecycle({tenantId:scope.tenantId,asOf,invoice:{tenantId:inv.tenant_id,status:inv.status,currency:inv.currency,totalMinor:inv.total_minor,allocatedMinor:inv.allocated_minor,dueDate:inv.due_on}});
      const schedule=JSON.parse(converted.schedule_json);
      if(!schedule||typeof schedule!=='object'||Array.isArray(schedule)||Object.keys(schedule).some(k=>!['depositDueMinor','instalments'].includes(k)))throw Error('sales_schedule_invalid');
      const payments=previewInvoicePayments({invoiceTotalMinor:inv.total_minor,...schedule});
      const money={invoiceId:inv.id,invoiceNumber:inv.invoice_number,invoiceMinor:inv.total_minor,recordedAllocatedMinor:life.allocatedMinor,recordedOutstandingMinor:life.outstandingMinor,depositDueMinor:Object.hasOwn(schedule,'depositDueMinor')?payments.depositDueMinor:null,depositRemainingMinor:Object.hasOwn(schedule,'depositDueMinor')?Math.max(0,payments.depositDueMinor-life.allocatedMinor):null,recordedOverdue:life.overdue};
      if(life.status==='cancelled')result=stage('invoice_void','Review void invoice; not a paid or completed sale.',money);
      else if(life.status==='paid'){
       let complete=false;
       const links=e.fulfilmentLinks;
       if(e.fulfilmentScopeConfirmed===true&&Array.isArray(links)&&links.length>0&&links.length<=20&&schedules&&schedules.length<3000){
        const keys=new Set();complete=true;
        for(const l of links){
         if(!l||!id(l.employeeId)||!id(l.locationId)||!id(l.reportId)||!ref(l.jobReference)||!['delivery','installation'].includes(l.jobType)||!ref(l.updatedAt)||l.quoteId!==q.id||l.quoteRevision!==q.revision||l.ownerConfirmedMapping!==true){complete=false;break;}
         const key=JSON.stringify([l.employeeId,l.locationId,l.jobType,l.jobReference.toLocaleLowerCase('en')]);
         if(keys.has(key)){complete=false;break;}keys.add(key);
         const current=scheduleSnapshot(schedules,l);
         if(!current||current.reportId!==l.reportId||current.updatedAt!==l.updatedAt||current.job.jobStatus!=='completed'||current.job.scheduledDate>asOf){complete=false;break;}
        }
       }
       result=complete?stage('paid_and_fulfilment_recorded','Review recorded paid and completed job evidence.',money):stage('paid_fulfilment_review','Finance records show paid; fulfilment not fully verified.',money);
      }else if(money.depositDueMinor===null)result=stage('deposit_terms_review','Deposit terms not recorded; do not assume amount or deadline.',money);
      else if(money.depositRemainingMinor>0)result=stage(life.allocatedMinor>0?'deposit_partially_allocated':'deposit_awaiting_allocation','Review recorded deposit coverage; no automatic follow-up.',money);
      else if(money.depositDueMinor===0)result=stage('balance_open_no_deposit_required','Recorded schedule requires no deposit; invoice balance remains open.',money);
      else result=stage('deposit_covered_balance_open','Recorded allocation covers deposit by display convention; balance remains open.',money);
     }
    }else result=stage('finance_link_review','Review invoice status or Finance linkage.');
   }
   // Existing follow-up drafts/approvals take priority; not a claim of delivery.
   const pending=await first("SELECT COUNT(*) n FROM customer_followups WHERE tenant_id=? AND customer_id=? AND status IN ('draft','approved')",scope.tenantId,e.customerId);
   record.pending=pending?.n??0;
   const next={...info,...result,followupReview:record.pending>0?'existing_customer_followup_review':'no_existing_active_customer_followup_found',automaticReminderEligible:false};
   rows.push(next);proof.push(record);
  }
  rows.sort((a,b)=>b.enquiryAgeDays-a.enquiryAgeDays||a.enquiryId.localeCompare(b.enquiryId));
  // Entire bounded source snapshot is compared again; no assumption of historical
  // completeness or causal attribution from an owner-selected cohort.
  return {rows,proof,invalid,conflicts:bad.size,schedules};
 }
 return async function review(p,cohortId){
  const scope=await owner(p);if(!id(cohortId))throw Error('sales_cohort_required');
  const t=now(),asOf=businessClock(new Date(t)).date,c=structuredClone(await loadOwnerCohort({...scope,cohortId}));
  if(!validDate(asOf)||!cohortValid(c,scope,cohortId,t))throw Error('sales_cohort_required');
  let r;try{r=await observe(scope,c,asOf,t)}catch{return safe('source_review_required');}
  await owner(p);
  const selection=await loadOwnerCohort({...scope,cohortId}),fresh=await observe(scope,c,asOf,t).catch(()=>null);
  if(!fresh||!same(r,fresh)||!same(c,selection)||!cohortValid(selection,scope,cohortId,now())||businessClock(new Date(now())).date!==asOf)return safe('sales_cohort_refresh_required');
  await owner(p);
  const counts={};for(const row of r.rows)counts[row.status]=(counts[row.status]??0)+1;
  const observedFunnel={enquiries:r.rows.length,linkedQuote:r.rows.filter(x=>x.quoteId).length,issuedQuote:r.rows.filter(x=>x.quoteStatus==='issued').length,ownerConfirmedAccepted:r.rows.filter(x=>x.customerAcceptance==='accepted'&&x.status!=='commercial_conflict_review').length,depositCovered:r.rows.filter(x=>x.depositDueMinor>0&&x.depositRemainingMinor===0&&x.status!=='invoice_void').length,recordedPaid:r.rows.filter(x=>['paid_fulfilment_review','paid_and_fulfilment_recorded'].includes(x.status)).length,recordedPaidAndFulfilled:r.rows.filter(x=>x.status==='paid_and_fulfilment_recorded').length};
  return safe('sales_conversion_review',{asOf,selectedEnquiries:c.enquiries.length,verifiedRows:r.rows.length,excludedRows:c.enquiries.length-r.rows.length,invalidRows:r.invalid,conflictingEnquiryIds:r.conflicts,stageCounts:counts,observedFunnel,items:r.rows,coverage:'owner_selected_cohort_only',conversionRate:null,reason:'No company-wide conversion percentage is inferred from selected or partial enquiry evidence.'});
 }
}
