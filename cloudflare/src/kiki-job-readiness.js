import {validateQuotationCustomPage} from '../../public/js/quotation-customizable-page-model.mjs';
import {ownerScheduledJobs} from './owner-installation-intelligence.js';
import {validDate,daysUntilDelivery} from './delivery-installation-reminders.js';

// Read-only, unmounted pilot. No separate job system, no order, reservation,
// employee assignment, customer message, weather fetch or dispatch.
// Host must authenticate principal, persist/verify explicit owner choices and
// return current owner-confirmed requirements/availability (not model output).
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,90}$/.test(x);
const str=(x,max=100)=>typeof x==='string'&&x.length>0&&x.length<=max&&x===x.trim()&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e]/.test(x);
const int=(x,min=0,max=1_000_000_000)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const safe=(state,out={})=>({state,...out,dispatchAuthorized:false,stockReserved:false,purchaseOrderCreated:false,employeeAssignmentCreated:false,externalSendAuthorized:false,paymentConfirmed:false});
const digest=async x=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(x)))),b=>b.toString(16).padStart(2,'0')).join('');
const stockKey=m=>JSON.stringify([m.sku,m.unit,m.responsibility]);
export function createKikiJobReadiness({env,loadOwnerSelection,businessClock,now=Date.now,privatePilotEnabled=false}={}){
 if(!env?.DB||typeof loadOwnerSelection!=='function'||typeof businessClock!=='function')throw Error('job_readiness_configuration_required');
 const first=(q,...a)=>env.DB.prepare(q).bind(...a).first();
 async function owner(p){
  if(privatePilotEnabled!==true||env.THEBE_EMPLOYEE_DAILY_REPORTS_ENABLED!=='true'||env.QUOTATION_COMMERCIAL_ENABLED!=='true'||p?.role!=='owner'||!id(p.id)||!id(p.tenantId))throw Error('job_readiness_owner_required');
  if((await first("SELECT 1 AS active FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active'",p.tenantId,p.id))?.active!==1)throw Error('job_readiness_owner_required');
  if(await first("SELECT id FROM deletion_requests WHERE tenant_id=? AND status IN ('approved','processing','failed','blocked') LIMIT 1",p.tenantId))throw Error('job_readiness_unavailable');
  return {tenantId:p.tenantId,ownerId:p.id};
 }
 function selectionValid(s,scope,selectionId,t){
  return s&&s.id===selectionId&&s.tenantId===scope.tenantId&&s.ownerId===scope.ownerId&&s.ownerSelected===true&&id(s.quoteId)&&int(s.quoteRevision,1)&&str(s.quoteReference,80)&&str(s.jobReference,80)&&['delivery','installation'].includes(s.jobType)&&validDate(s.scheduledDate)&&id(s.locationId)&&Array.isArray(s.crewIds)&&s.crewIds.length>0&&s.crewIds.length<=20&&s.crewIds.every(id)&&new Set(s.crewIds).size===s.crewIds.length&&Number.isSafeInteger(s.expiresAt)&&s.expiresAt>t&&s.expiresAt-t<=30*60000;
 }
 async function sources(scope,s,today){
  const q=await first("SELECT id,tenant_id,kind,status,revision,number,total_minor,document_json,updated_at FROM quotation_commercial_documents WHERE tenant_id=? AND id=?",scope.tenantId,s.quoteId);
  if(!q||q.tenant_id!==scope.tenantId||q.kind!=='quote'||q.status!=='issued'||q.revision!==s.quoteRevision||q.number!==s.quoteReference)return null;
  const document=JSON.parse(q.document_json),validated=validateQuotationCustomPage(document);
  if(document.quoteNumber!==q.number||validated.totalCents!==q.total_minor)throw Error('job_quote_integrity');
  const loc=await first("SELECT id FROM operating_locations WHERE tenant_id=? AND id=? AND active=1",scope.tenantId,s.locationId);
  if(!loc)return null;
  const schedule=await ownerScheduledJobs(env,scope.tenantId,today);
  return {q,lines:validated.items.map(({description,quantity,unit,kind,group})=>({description,quantity,unit:unit??null,kind:kind??null,group:group??null})),schedule};
 }
 async function review(p,selectionId){
  const scope=await owner(p);if(!id(selectionId))throw Error('job_selection_required');
  const t=now(),today=businessClock(new Date(t)).date,s=structuredClone(await loadOwnerSelection({...scope,selectionId}));
  if(!validDate(today)||!selectionValid(s,scope,selectionId,t))throw Error('job_selection_required');
  const r=await sources(scope,s,today);
  if(!r)return safe('job_source_refresh_required');
  const lines=r.lines.map((line,index)=>({index,...line}));
  const quote={id:r.q.id,reference:r.q.number,revision:r.q.revision};
  // Issuance or an employee report is NOT customer acceptance. The selection
  // must explicitly bind an owner's acceptance confirmation to this exact quote.
  if(s.customerAcceptanceConfirmed!==true||s.acceptanceQuoteId!==r.q.id||s.acceptanceQuoteRevision!==r.q.revision||
   s.acceptanceQuoteReference!==r.q.number)return safe('customer_acceptance_review_required',{quote,lines});
  if(s.jobReference!==s.quoteReference&&s.explicitJobReferenceMapping!==true)return safe('job_reference_mapping_required',{quote,lines});
  const blockers=[],flag=(code,detail={})=>blockers.push({code,...detail});
  const horizon=daysUntilDelivery(s.scheduledDate,today);
  if(horizon<0||horizon>4)flag('outside_verified_schedule_window');
  if(r.schedule.complete!==true)flag('schedule_partial');
  const selected=r.schedule.jobs.filter(j=>j.jobReference===s.jobReference&&j.jobType===s.jobType&&j.scheduledDate===s.scheduledDate&&j.locationId===s.locationId);
  const crew=[];
  for(const employeeId of s.crewIds){
   const jobs=selected.filter(x=>x.employeeId===employeeId);
   if(jobs.length!==1){flag('crew_schedule_not_confirmed',{employeeId});continue;}
   const job=jobs[0];crew.push({employeeId,sourceReportId:job.sourceReportId,scheduledDate:job.scheduledDate,startTime:job.startTime??null,endTime:job.endTime??null});
   if(job.readiness!=='ready')flag(job.readiness==='blocked'?'reported_job_blocked':'reported_readiness_unknown',{employeeId});
   if(!job.startTime||!job.endTime)flag('job_time_unconfirmed',{employeeId});
   const others=r.schedule.jobs.filter(j=>j.employeeId===employeeId&&j.scheduledDate===job.scheduledDate&&j.key!==job.key);
   for(const other of others){
    if(!job.startTime||!job.endTime||!other.startTime||!other.endTime)flag('another_job_time_unknown',{employeeId,jobReference:other.jobReference});
    else if(job.startTime<other.endTime&&other.startTime<job.endTime)flag('crew_time_conflict',{employeeId,jobReference:other.jobReference});
    else flag('travel_buffer_review',{employeeId,jobReference:other.jobReference});
   }
  }
  if(selected.some(j=>!s.crewIds.includes(j.employeeId)))flag('additional_reported_crew_review');
  const requirements=s.materialRequirements,availability=s.materialAvailability,covered=s.reviewedLineIndexes;
  if(s.materialScopeConfirmed!==true||!Array.isArray(covered)||covered.length>lines.length||covered.some(i=>!int(i,0,lines.length-1))||new Set(covered).size!==covered.length)flag('material_scope_review_required');
  const coverage=new Set(Array.isArray(covered)?covered.filter(i=>int(i,0,lines.length-1)):[]);
  for(const l of lines)if(!coverage.has(l.index))flag('quote_line_not_reviewed',{lineIndex:l.index});
  if(!Array.isArray(requirements)||requirements.length>200||!Array.isArray(availability)||availability.length>200)throw Error('material_selection_invalid');
  const totals=new Map(),lineKeys=new Set(),mapped=new Set(),unitsBySku=new Map();
  for(const m of requirements){
   if(!m||!int(m.lineIndex,0,lines.length-1)||!str(m.sku,100)||!str(m.unit,20)||!int(m.quantityMilli,1)||!['company','client'].includes(m.responsibility)||!['quoted_product','owner_confirmed_bom','owner_confirmed_boq'].includes(m.basis))throw Error('material_selection_invalid');
   const line=lines[m.lineIndex],key=stockKey(m),lk=JSON.stringify([m.lineIndex,key]);
   const unitKey=JSON.stringify([m.sku,m.responsibility]);
   if(unitsBySku.has(unitKey)&&unitsBySku.get(unitKey)!==m.unit)throw Error('material_unit_mapping_required');
   unitsBySku.set(unitKey,m.unit);
   if(m.basis!=='quoted_product'&&(!str(m.sourceReference,120)||!int(m.sourceRevision,1)||m.quantityConfirmed!==true))throw Error('material_source_confirmation_required');
   if(lineKeys.has(lk))throw Error('duplicate_material_requirement');
   lineKeys.add(lk);mapped.add(m.lineIndex);
   // Direct quote reuse only for a documented product, exact unit and quantity.
   // BOM/BOQ quantities are separately confirmed; never infer from quote price.
   if(m.basis==='quoted_product'&&(line.kind!=='product'||!line.unit||line.unit!==m.unit||m.quantityMilli!==line.quantity*1000))throw Error('quoted_material_quantity_mismatch');
   if(m.basis==='quoted_product'&&requirements.filter(x=>x?.lineIndex===m.lineIndex).length!==1)throw Error('duplicate_direct_product_requirement');
   const total=totals.get(key)??{sku:m.sku,unit:m.unit,responsibility:m.responsibility,requiredMilli:0,sourceLineIndexes:[]};
   if(!int(total.requiredMilli+m.quantityMilli,1))throw Error('material_quantity_overflow');
   total.requiredMilli+=m.quantityMilli;total.sourceLineIndexes.push(m.lineIndex);totals.set(key,total);
  }
  for(const l of lines)if(l.kind==='product'&&!mapped.has(l.index))flag('product_material_unmapped',{lineIndex:l.index});
  const verified=new Map();
  for(const a of availability){
   if(!a||!str(a.sku,100)||!str(a.unit,20)||!['company','client'].includes(a.responsibility)||!int(a.availableForJobMilli)||a.ownerConfirmed!==true||a.tenantId!==scope.tenantId||a.locationId!==s.locationId||
    a.quoteId!==s.quoteId||a.quoteRevision!==s.quoteRevision||a.jobReference!==s.jobReference||a.scheduledDate!==s.scheduledDate||
    !Number.isSafeInteger(a.confirmedAt)||a.confirmedAt>t||t-a.confirmedAt>86400000)throw Error('material_availability_unverified');
   const key=stockKey(a);if(verified.has(key)||!totals.has(key))throw Error('duplicate_or_unmapped_availability');
   verified.set(key,a.availableForJobMilli);
  }
  const materials=[...totals.entries()].map(([key,m])=>{
   const available=verified.has(key)?verified.get(key):null,shortage=available===null?null:Math.max(0,m.requiredMilli-available);
   if(available===null)flag('material_availability_unknown',{sku:m.sku,unit:m.unit,responsibility:m.responsibility});
   else if(shortage>0)flag(m.responsibility==='client'?'client_material_delivery_shortage':'company_material_shortage',{sku:m.sku,unit:m.unit,shortageMilli:shortage});
   return {...m,availableForJobMilli:available,shortageMilli:shortage};
  });
  for(const check of ['siteAccessConfirmed','transportConfirmed','scopeConfirmed'])if(s[check]!==true)flag(check==='siteAccessConfirmed'?'site_access_review':check==='transportConfirmed'?'transport_review':'scope_review');
  // No claim a site measurement, waterproofing cure or client material is
  // complete: these remain owner's explicit existing job/BOQ checklist checks.
  const checks=s.siteChecks;
  if(!Array.isArray(checks)||checks.length>40||checks.some(c=>!c||!str(c.label,120)||typeof c.confirmed!=='boolean'))throw Error('site_checks_invalid');
  if(s.siteChecksComplete!==true)flag('site_checklist_incomplete');
  for(const c of checks)if(!c.confirmed)flag('site_check_pending',{label:c.label});
  await owner(p);
  const selection=await loadOwnerSelection({...scope,selectionId}),fresh=await sources(scope,s,today);
  if(!fresh||!same(fresh,r)||!same(s,selection)||!selectionValid(selection,scope,selectionId,now())||businessClock(new Date(now())).date!==today)return safe('job_source_refresh_required');
  await owner(p);
  return safe(blockers.length?'job_readiness_review_required':'job_ready_for_owner_review',{
   quote,jobReference:s.jobReference,jobType:s.jobType,scheduledDate:s.scheduledDate,locationId:s.locationId,crew,materials,blockers,
   reviewDigest:await digest({scope,s,r}),customerAcceptance:'owner_confirmed',scheduleComplete:r.schedule.complete===true,
   message:'Planning review only. Confirm current site, stock, crew and travel before dispatch; no work or orders have been issued.'
  });
 }
 return {review};
}
