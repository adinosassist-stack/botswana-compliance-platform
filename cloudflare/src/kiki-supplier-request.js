import {createKikiJobReadiness} from './kiki-job-readiness.js';
import {validDate} from './delivery-installation-reminders.js';

// Owner-only, disabled/unmounted, draft only. Reuses job material review and
// canonical supplier records. No supplier discovery, prices, order, stock or send.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,90}$/.test(x);
const plain=(x,n)=>typeof x==='string'&&x.length>0&&x.length<=n&&x===x.trim()&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(x);
const qty=x=>Number.isSafeInteger(x)&&x>0&&x<=1_000_000_000;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const key=x=>JSON.stringify([x.sku,x.unit]);
const formatted=m=>String(Math.floor(m/1000))+(m%1000?'.'+String(m%1000).padStart(3,'0').replace(/0+$/,''):'');
const safe=(state,data={})=>({state,...data,readOnly:true,sendAuthorized:false,purchaseOrderCreated:false,stockReserved:false,paymentAuthorized:false,priceKnown:false,dispatchAuthorized:false});
const materialBlockers=new Set(['material_scope_review_required','quote_line_not_reviewed','product_material_unmapped']);
export function createKikiSupplierRequest({env,loadOwnerSelection,businessClock,now=Date.now,privatePilotEnabled=false}={}){
 if(!env?.DB||typeof loadOwnerSelection!=='function'||typeof businessClock!=='function')throw Error('supplier_request_configuration_required');
 const first=(sql,...args)=>env.DB.prepare(sql).bind(...args).first();
 async function owner(p){
  if(privatePilotEnabled!==true||env.QUOTATION_COMMERCIAL_ENABLED!=='true'||env.THEBE_EMPLOYEE_DAILY_REPORTS_ENABLED!=='true'||p?.role!=='owner'||!id(p.id)||!id(p.tenantId))throw Error('supplier_request_owner_required');
  if((await first("SELECT 1 AS active FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active'",p.tenantId,p.id))?.active!==1)throw Error('supplier_request_owner_required');
  if(await first("SELECT id FROM deletion_requests WHERE tenant_id=? AND status IN ('approved','processing','failed','blocked') LIMIT 1",p.tenantId))throw Error('supplier_request_unavailable');
  return {tenantId:p.tenantId,ownerId:p.id};
 }
 function valid(s,scope,idValue,t,today){
  return s&&s.tenantId===scope.tenantId&&s.ownerId===scope.ownerId&&s.id===idValue&&s.ownerSelected===true&&id(s.supplierId)&&Number.isSafeInteger(s.expiresAt)&&s.expiresAt>t&&s.expiresAt-t<=1800000&&Number.isSafeInteger(s.confirmedAt)&&s.confirmedAt>0&&s.confirmedAt<=t&&t-s.confirmedAt<=86400000&&s.pendingPurchasesAccountedFor===true&&s.jobSelection?.tenantId===scope.tenantId&&s.jobSelection?.ownerId===scope.ownerId&&id(s.jobSelection?.id)&&validDate(s.jobSelection.scheduledDate)&&validDate(s.requiredBy)&&s.requiredBy>=today&&s.requiredBy<=s.jobSelection.scheduledDate&&Array.isArray(s.requestLines)&&s.requestLines.length>0&&s.requestLines.length<=50&&['pickup','delivery'].includes(s.fulfilment)&&(s.fulfilment==='pickup'||s.deliveryLocalityApproved===true&&plain(s.deliveryLocality,100));
 }
 async function observe(p,s){
  let r;try{
   const readiness=createKikiJobReadiness({env,privatePilotEnabled,now,businessClock,loadOwnerSelection:async()=>structuredClone(s.jobSelection)});
   r=await readiness.review(p,s.jobSelection.id);
  }catch{return {state:'job_review_required'};}
  if(!['job_readiness_review_required','job_ready_for_owner_review'].includes(r.state)||r.customerAcceptance!=='owner_confirmed')return {state:'job_review_required'};
  if(r.blockers.some(x=>materialBlockers.has(x.code))||r.materials.some(x=>x.responsibility==='company'&&x.shortageMilli===null))return {state:'material_review_required'};
  const company=r.materials.filter(x=>x.responsibility==='company'&&x.shortageMilli>0);
  const byKey=new Map(company.map(x=>[key(x),x])),seen=new Set(),lines=[];
  for(const x of s.requestLines){
   if(!x||!plain(x.sku,100)||!plain(x.unit,20)||!qty(x.shortageMilli)||!plain(x.supplierSpecification,180)||x.specificationConfirmed!==true)return {state:'material_review_required'};
   const k=key(x),m=byKey.get(k);
   if(!m||seen.has(k)||x.shortageMilli!==m.shortageMilli)return {state:'material_review_required'};
   seen.add(k);
   lines.push({sku:x.sku,unit:x.unit,quantityMilli:m.shortageMilli,quantity:formatted(m.shortageMilli),specification:x.supplierSpecification});
  }
  let supplier;try{
   supplier=await first("SELECT id,tenant_id,name,status,updated_at FROM finance_suppliers WHERE tenant_id=? AND id=? AND status='active'",s.tenantId,s.supplierId);
  }catch{return {state:'source_unavailable'};}
  if(!supplier||supplier.tenant_id!==s.tenantId||supplier.status!=='active'||!plain(supplier.name,200))return {state:'supplier_review_required'};
  return {state:'ready',supplier,lines,jobProof:r.reviewDigest,quote:r.quote,jobReference:r.jobReference,unselectedCompanyShortageCount:company.length-lines.length,clientSupplyReviewCount:r.materials.filter(x=>x.responsibility==='client'&&(x.shortageMilli===null||x.shortageMilli>0)).length,jobBlockerCount:r.blockers.length};
 }
 return async function review(p,selectionId){
  const scope=await owner(p);if(!id(selectionId))throw Error('supplier_request_selection_required');
  const t=now(),today=businessClock(new Date(t)).date;
  if(!Number.isSafeInteger(t)||!validDate(today))throw Error('supplier_request_date_invalid');
  const s=structuredClone(await loadOwnerSelection({...scope,selectionId}));
  if(!valid(s,scope,selectionId,t,today))return safe('selection_review_required');
  const r=await observe(p,s);
  if(r.state!=='ready')return safe(r.state);
  const current=await loadOwnerSelection({...scope,selectionId}),fresh=await observe(p,s);
  if(!same(s,current)||!same(r,fresh)||!valid(current,scope,selectionId,now(),today)||businessClock(new Date(now())).date!==today)return safe('refresh_required');
  await owner(p);
  // Keep internal quote/job references, customer data, price/margin, addresses
  // and staff details out of the supplier-facing draft. Exact owner-confirmed
  // specification and locality are separate from private job source fields.
  const locality=s.fulfilment==='delivery'? 'Please quote delivery to '+s.deliveryLocality+'.':'Please confirm availability for collection.';
  const draft=['Hello '+r.supplier.name+',','Please send a quotation for the following materials:',...r.lines.map(l=>'- '+l.specification+' | '+l.quantity+' '+l.unit),locality,'Required by '+s.requiredBy+'. Please confirm availability, lead time, pack sizes, unit price, VAT, total and quotation validity.'+(s.fulfilment==='delivery'?' Show delivery charge separately.':''),'This is a request for pricing only, not a purchase order. Thank you.'].join('\n');
  return safe('supplier_request_draft',{supplierId:r.supplier.id,supplierName:r.supplier.name,quote:r.quote,jobReference:r.jobReference,requiredBy:s.requiredBy,fulfilment:s.fulfilment,lines:r.lines,unselectedCompanyShortageCount:r.unselectedCompanyShortageCount,allCompanyShortagesIncluded:r.unselectedCompanyShortageCount===0,clientSupplyReviewCount:r.clientSupplyReviewCount,jobBlockerCount:r.jobBlockerCount,draft,sourceAuthority:'current_job_review_and_owner_confirmed_net_requirements_not_live_inventory',reviewRequired:true});
 }
}
