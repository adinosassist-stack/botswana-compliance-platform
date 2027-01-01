/** Fixed-purpose machine control for a single disposable hosted document window.
 * Only the private staging workspace version receives the ephemeral secrets.
 */
import {createAccessProtectedGateway} from "../../server/quotation-commercial-staging-gateway.mjs";
import {hostedDocumentWindowOpen} from "./general-ai-dock-staging-relay.js";
export const DOCUMENT_WINDOW_CONTROL_PATH="/dock-staging/document-window-control";
const EXPORT_STORAGE_CONTROL_PATH="/dock-staging/export-storage-control";
const EXPORT_BACKEND_ORIGIN="https://ai-staging.thebedesk.com";
const exportActions=new Set(["export_inventory","export_evidence","export_cleanup","export_qualify"]);
const origin="https://dock-staging.thebedesk.com";
const database="c63255cf-c589-4f6b-99c7-2d2e437566b5";
const hex=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const require=(ok,code)=>{if(!ok)throw Error(code)};
const resultHeader="x-dock-document-window-result";
const deny=(status=404,outcome)=>new Response(null,{status,headers:{"cache-control":"private, no-store","x-content-type-options":"nosniff",...(outcome?{[resultHeader]:outcome}:{})}});
function scope(env,now){
 const tenant=env?.DOCK_RESEARCH_FIXTURE_TENANT_ID,user=env?.DOCK_RESEARCH_FIXTURE_USER_ID;
 const match=/^(dock-fixture-[a-f0-9]{32})-tenant$/.exec(tenant??"");
 const deadline=Number(env?.DOCK_DOCUMENT_WINDOW_DEADLINE);
 const control=env?.DOCK_DOCUMENT_WINDOW_CONTROL,hash=env?.DOCK_DOCUMENT_WINDOW_SESSION_HASH,csrf=env?.DOCK_DOCUMENT_WINDOW_CSRF;
 if(env?.APP_ENV!=="staging"||env.DOCK_STAGING_PROVIDER!=="openai-document"||
    env.DOCK_STAGING_ADMISSION_ENABLED!=="true"||env.DOCK_STAGING_WORKSPACE_ORIGIN!==origin||
    !match||user!==match[1]+"-user"||!hex(control)||!hex(hash)||!hex(csrf)||
    new Set([control,hash,csrf]).size!==3||!/^\d{13}$/.test(env.DOCK_DOCUMENT_WINDOW_DEADLINE??"")||
    !Number.isSafeInteger(deadline)||deadline-now>600000||now-deadline>900000||
    !env.DB?.prepare||!env.DB?.batch)return null;
 return {tenant,user,email:match[1]+"@dock.invalid",publicId:match[1]+"-session",control,hash,csrf,deadline};
}
async function batch(db,statements){
 const result=await db.batch(statements);
 require(Array.isArray(result)&&result.length===statements.length&&result.every(x=>x?.success===true),"window_batch_unverified");
 return result;
}
const accounting=["ai_usage_journal","ai_budget_reservation","ai_monthly_budget"];
async function counts(db,s){
 const row=await stmt(db,`SELECT
  (SELECT count(*) FROM tenants WHERE id=?) AS tenants,
  (SELECT count(*) FROM users WHERE id=? OR email=?) AS users,
  (SELECT count(*) FROM memberships WHERE user_id=? OR tenant_id=?) AS memberships,
  (SELECT count(*) FROM sessions WHERE user_id=? OR tenant_id=? OR public_id=? OR token_hash=?) AS sessions,
  (SELECT count(*) FROM app_state WHERE tenant_id=?) AS workspace,
  (SELECT count(*) FROM ai_monthly_budget WHERE tenant_id=?) AS budgets,
  (SELECT count(*) FROM ai_budget_reservation WHERE tenant_id=?) AS reservations,
  (SELECT count(*) FROM ai_usage_journal WHERE tenant_id=?) AS usage,
  (SELECT count(*) FROM ai_usage_journal WHERE tenant_id=? AND provider='openai' AND usage_known=1) AS knownUsage`,
  s.tenant,s.user,s.email,s.user,s.tenant,s.user,s.tenant,s.publicId,s.hash,s.tenant,s.tenant,s.tenant,s.tenant,s.tenant).first();
 require(row&&Object.values(row).every(n=>Number.isSafeInteger(n)&&n>=0),"window_counts_unverified");
 return row;
}
async function verifyScope(db,s){
 const marker=await stmt(db,"SELECT database_id,environment FROM dock_staging_identity WHERE id=1").first();
 require(marker?.database_id===database&&marker.environment==="dock-hosted-staging","window_database_identity");
 const foreign=await stmt(db,`SELECT
  (SELECT count(*) FROM users WHERE (id=? OR email=?) AND NOT(id=? AND email=?))
  +(SELECT count(*) FROM memberships WHERE (user_id=? OR tenant_id=?) AND NOT(user_id=? AND tenant_id=? AND role='owner'))
  +(SELECT count(*) FROM sessions WHERE (user_id=? OR tenant_id=? OR public_id=? OR token_hash=?)
      AND NOT(user_id=? AND tenant_id=? AND public_id=? AND role='owner' AND csrf_token=?)) AS n`,
  s.user,s.email,s.user,s.email,s.user,s.tenant,s.user,s.tenant,
  s.user,s.tenant,s.publicId,s.hash,s.user,s.tenant,s.publicId,s.csrf).first();
 require(foreign?.n===0,"window_identity_conflict");
}
export async function mutateDocumentWindow(env,action,now=Date.now()){
 const s=scope(env,now);require(s&&["create","status","revoke","cleanup"].includes(action),"window_scope");
 const db=env.DB;await verifyScope(db,s);
 const before=await counts(db,s);
 if(action==="status")return {ok:true,...before};
 if(action==="create"){
  require(hostedDocumentWindowOpen(env,now)&&s.deadline-now>=30000&&Object.values(before).every(n=>n===0),"window_create_denied");
  const result=await batch(db,[
   stmt(db,"INSERT INTO tenants(id,name) VALUES(?,?)",s.tenant,"Synthetic document window"),
   stmt(db,"INSERT INTO users(id,email,display_name,onboarding_complete) VALUES(?,?,?,1)",s.user,s.email,"Synthetic document tester"),
   stmt(db,"INSERT INTO memberships(tenant_id,user_id,role,status) VALUES(?,?,'owner','active')",s.tenant,s.user),
   stmt(db,"INSERT INTO app_state(tenant_id,version,state_json) VALUES(?,1,'{}')",s.tenant),
   stmt(db,`INSERT INTO sessions(token_hash,public_id,user_id,tenant_id,role,csrf_token,session_generation,expires_at)
     VALUES(?,?,?,?,'owner',?,0,datetime(?/1000,'unixepoch'))`,s.hash,s.publicId,s.user,s.tenant,s.csrf,s.deadline),
   stmt(db,"INSERT INTO ai_monthly_budget(tenant_id,period,limit_micro_usd) VALUES(?,strftime('%Y-%m','now'),200000)",s.tenant)
  ]);
  require(result.every(r=>r.meta?.changes===1),"window_create_unverified");
 }else if(action==="revoke"){
  await batch(db,[stmt(db,"DELETE FROM sessions WHERE public_id=? AND user_id=? AND tenant_id=? AND role='owner' AND csrf_token=?",s.publicId,s.user,s.tenant,s.csrf)]);
  require((await counts(db,s)).sessions===0,"window_revocation_unverified");
 }else{
  // Runner must first restore the backend, drain admitted requests and revoke.
  // No cleanup of a live/rekeyed session or any unrelated account is allowed.
  require(now>=s.deadline&&before.sessions===0,"window_cleanup_not_revoked");
  await batch(db,[
   ...accounting.map(table=>stmt(db,"DELETE FROM "+table+" WHERE tenant_id=?",s.tenant)),
   stmt(db,"DELETE FROM app_state WHERE tenant_id=?",s.tenant),
   stmt(db,"DELETE FROM memberships WHERE user_id=? AND tenant_id=? AND role='owner'",s.user,s.tenant),
   stmt(db,"DELETE FROM users WHERE id=? AND email=?",s.user,s.email),
   stmt(db,"DELETE FROM tenants WHERE id=?",s.tenant)
  ]);
  require(Object.values(await counts(db,s)).every(n=>n===0),"window_cleanup_unverified");
 }
 return {ok:true};
}
function same(a,b){
 if(!hex(a)||!hex(b))return false;
 let diff=0;for(let i=0;i<64;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;
}
// An HTTP POST with no content may still have an empty ReadableStream.
// Reject any actual bytes without buffering arbitrary caller content.
async function emptyControlBody(request){
 const length=request.headers.get("content-length");
 if(length!==null&&length!=="0")return false;
 if(request.body===null)return true;
 const reader=request.body.getReader();
 try{const {done,value}=await reader.read();return done===true&&(!value||value.byteLength===0)}
 catch{return false}
 finally{void reader.cancel().catch(()=>{});reader.releaseLock()}
}
const mutationCodes=new Set(["window_batch_unverified","window_counts_unverified","window_database_identity","window_identity_conflict","window_scope","window_create_denied","window_create_unverified","window_revocation_unverified","window_cleanup_not_revoked","window_cleanup_unverified","window_export_relay_unavailable","window_export_access_assertion_missing","window_export_relay_rejected","window_export_relay_response_too_large","window_export_relay_unverified"]);
export async function handleDocumentWindowControl(request,env,{fetchImpl=fetch,report=event=>console.info(JSON.stringify(event))}={}){
 const action=request.headers.get("x-dock-rehearsal-action");
 // No raw diagnostics or response markings until the exact short-lived
 // control credential and fixed staging endpoint have been established.
 if(env?.APP_ENV!=="staging"||env.DOCK_STAGING_PROVIDER!=="openai-document"||
    request.url!==origin+DOCUMENT_WINDOW_CONTROL_PATH||request.method!=="POST"||
    request.headers.get("origin")!==origin||
    !["create","status","revoke","cleanup",...exportActions].includes(action)||
    !same(request.headers.get("x-dock-rehearsal-control"),env.DOCK_DOCUMENT_WINDOW_CONTROL))return deny();
 const rawRay=request.headers.get("cf-ray")??"";
 const ray=/^[a-f0-9]{16,32}(?:-[A-Z]{3})?$/.test(rawRay)?rawRay:undefined;
 const emit=outcome=>report({event:"dock_document_window_control",action,outcome,...(ray?{rayId:ray}:{})});
 const s=scope(env,Date.now());
 if(!s){emit("scope_rejected");return deny()}
 try{
  const gateway=createAccessProtectedGateway({workspaceOrigin:origin,teamOrigin:env.DOCK_STAGING_ACCESS_TEAM_ORIGIN,
   audience:env.DOCK_STAGING_ACCESS_AUD,fetchImpl,forward:async verified=>{
    // Parse no caller data. Require the cryptographically verified Access
    // assertion before even examining an empty transport body.
    if(!await emptyControlBody(verified)){emit("body_rejected");return deny(404,"body_rejected")}
    try{
     let result;
     if(exportActions.has(action)){
      if(typeof env.STAGING_AI?.fetch!=="function")throw Error("window_export_relay_unavailable");
      const assertion=verified.headers.get("cf-access-jwt-assertion");
      if(typeof assertion!=="string"||assertion.length>16384)throw Error("window_export_access_assertion_missing");
      const relayed=await env.STAGING_AI.fetch(new Request(EXPORT_BACKEND_ORIGIN+EXPORT_STORAGE_CONTROL_PATH,{
       method:"POST",headers:{origin:EXPORT_BACKEND_ORIGIN,"cf-access-jwt-assertion":assertion,
        "x-dock-rehearsal-action":action,"x-dock-rehearsal-control":env.DOCK_DOCUMENT_WINDOW_CONTROL}
      }));
      if(!relayed.ok)throw Error("window_export_relay_rejected");
      const text=await relayed.text();
      if(text.length>8192)throw Error("window_export_relay_response_too_large");
      result=JSON.parse(text);
      if(result?.ok!==true)throw Error("window_export_relay_unverified");
     }else result=await mutateDocumentWindow(env,action);
     emit("ok");return Response.json(result,{headers:{"cache-control":"private, no-store",[resultHeader]:"ok"}});
    }catch(error){
     const code=mutationCodes.has(error?.message)?error.message:"window_mutation_error";
     emit(code);return deny(409,code);
    }
   }});
  const response=await gateway.fetch(request);
  if(!response.headers.has(resultHeader))emit("access_assertion_rejected");
  return response;
 }catch{emit("access_gateway_error");return deny()}
}
