import {recordVendorEvent,readVendorDay,vendorSubscriptionCurrent} from '../../server/vendor-retail-store.mjs';
const ROOT='/api/vendor';
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
const validationErrors=new Set(['invalid_event','invalid_event_kind','invalid_offline_capture','offline_cash_sale_only','invalid_price','invalid_adjustment','invalid_return','invalid_cash_close','cash_variance_reason_required','invalid_product','invalid_receipt','invalid_quantity','invalid_spoilage','invalid_expense','invalid_payment_method','invalid_sale','invalid_scope','invalid_request','invalid_lines','invalid_catalogue','invalid_catalogue_item','invalid_catalogue_values','invalid_empty_stock_cost','invalid_stock_units','invalid_line','invalid_sale_units','zero_line_total','invalid_tenders','invalid_tender','tender_total_mismatch','invalid_customer','credit_requires_customer','amount_overflow']);
/** Default-off adapter. Not mounted in production. Host supplies canonical
 * authenticated session, origin/CSRF guard and bounded readJson. */
export async function handleVendorRetailRequest({request,url=new URL(request.url),env,auth,readJson,mutationAllowed}){
 if(url.pathname!==ROOT&&!url.pathname.startsWith(ROOT+'/'))return null;
 if(env?.THEBE_VENDOR_MODE_ENABLED!=='true')return response({error:'vendor_unavailable'},404);
 if(!auth?.tenant_id||!auth?.user_id)return response({error:'unauthenticated'},401);
 if(auth.role!=='owner')return response({error:'vendor_forbidden'},403);
 if(request.headers.get('x-vendor-tenant')!==auth.tenant_id||request.headers.get('x-vendor-actor')!==auth.user_id)return response({error:'vendor_session_changed'},409);
 try{
 if(url.pathname===ROOT+'/locations'&&request.method==='GET'){
  const result=await env.DB.prepare("SELECT id,name FROM operating_locations WHERE tenant_id=? AND active=1 ORDER BY name LIMIT 101").bind(auth.tenant_id).all();
  if((result.results||[]).length>100)return response({error:'location_limit'},409);
  return response({items:result.results||[]});
 }
 const match=url.pathname.match(/^\/api\/vendor\/locations\/([A-Za-z0-9_-]{1,120})\/(day|events)$/);
 if(!match)return response({error:'vendor_route_not_found'},404);
 const scope={tenantId:auth.tenant_id,actorId:auth.user_id,role:auth.role,locationId:match[1]};
  if(match[2]==='day'&&request.method==='GET'){
   const day=await readVendorDay({db:env.DB,scope});
   // Preserve authenticated records even if the billing lookup is unavailable; fail closed for writes.
   return response({...day,canRecord:await vendorSubscriptionCurrent(env.DB,scope.tenantId).catch(()=>false)});
  }
  if(match[2]==='events'&&request.method==='POST'){
   if(typeof mutationAllowed!=='function'||!await mutationAllowed(request,auth))return response({error:'csrf_or_origin_failed'},403);
   if(typeof readJson!=='function')return response({error:'vendor_unavailable'},503);
   let body;try{body=await readJson(request,{maxBytes:24*1024});}catch{return response({error:'invalid_request_body'},400);}
   const result=await recordVendorEvent({db:env.DB,scope,request:body});
   return response(result,result.replayed?200:201);
  }
  return response({error:'method_not_allowed'},405);
 }catch(error){
  const code=String(error?.code||error?.message||'');
  if(code==='vendor_forbidden')return response({error:code},403);
  if(code==='vendor_subscription_inactive')return response({error:code},402);
  if(['stock_unavailable','vendor_conflict_refresh','cash_return_only','vendor_request_conflict','canonical_credit_invoice_required','catalogue_limit','day_limit'].includes(code))return response({error:code},409);
  if(validationErrors.has(code))return response({error:code},400);
  return response({error:'vendor_record_unavailable'},503);
 }
}
