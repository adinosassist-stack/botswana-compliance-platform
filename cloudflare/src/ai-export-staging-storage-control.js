/** Fixed-purpose, Access-gated storage control for the isolated hosted PDF staging window. */
import {createAccessProtectedGateway} from "../../server/quotation-commercial-staging-gateway.mjs";
export const AI_EXPORT_STORAGE_CONTROL_PATH="/dock-staging/export-storage-control";
const backendOrigin="https://ai-staging.thebedesk.com";
const databaseId="f962cc50-9cdb-4a20-a6ad-1b378c39f6ad";
const bucketName="bw-ai-exports-production-compatible-staging";
const tables=Object.freeze(["ai_document_export_jobs","ai_document_export_quota","ai_document_drafts"]);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const hex=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const deny=(status=404)=>new Response(null,{status,headers:{"cache-control":"private, no-store","x-content-type-options":"nosniff"}});
// Keep the storage-control overlay self-contained: the pinned Release 747 seal
// predates the newer relay export, and sealed source files must remain intact.
function hostedDocumentWindowOpen(env,now=Date.now()){
 const raw=env?.DOCK_DOCUMENT_WINDOW_DEADLINE;
 if(env?.APP_ENV!=="staging"||env?.DOCK_STAGING_PROVIDER!=="openai-document"||
    typeof raw!=="string"||!/^\\d{13}$/.test(raw)||!Number.isSafeInteger(now))return false;
 const deadline=Number(raw);
 return deadline>now&&deadline-now<=10*60*1000;
}
const need=(ok,code)=>{if(!ok)throw Error(code)};
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
function scope(env,now){
 const tenant=env?.DOCK_RESEARCH_FIXTURE_TENANT_ID,actor=env?.DOCK_RESEARCH_FIXTURE_USER_ID;
 const match=/^(dock-fixture-[a-f0-9]{32})-tenant$/.exec(tenant??"");
 const deadline=Number(env?.DOCK_DOCUMENT_WINDOW_DEADLINE);
 if(env?.APP_ENV!=="staging"||env.DOCK_STAGING_PROVIDER!=="openai-document"||
    env.THEBE_AI_COMPATIBLE_STAGING_PDF_ENABLED!=="true"||env.DOCK_STAGING_ADMISSION_ENABLED!=="true"||
    env.AI_EXPORT_STAGING_DATABASE_ID!==databaseId||env.AI_EXPORT_STAGING_BUCKET!==bucketName||
    !match||actor!==match[1]+"-user"||!hex(env.DOCK_DOCUMENT_WINDOW_CONTROL)||
    !/^\d{13}$/.test(env.DOCK_DOCUMENT_WINDOW_DEADLINE??"")||
    !Number.isSafeInteger(deadline)||deadline-now>600000||now-deadline>900000||
    typeof env.AI_EXPORT_DB?.prepare!=="function"||typeof env.AI_EXPORT_DB?.batch!=="function"||
    env.AI_EXPORT_DB===env.DB||env.AI_EXPORT_DB===env.AI_BUDGET_DB||
    typeof env.EXPORTS?.list!=="function"||typeof env.EXPORTS?.delete!=="function"||
    env.EXPORTS===env.EVIDENCE)return null;
 return {tenant,actor,deadline,db:env.AI_EXPORT_DB,bucket:env.EXPORTS};
}
async function count(db,table,tenant,actor){
 const row=await stmt(db,"SELECT count(*) AS n FROM "+table+" WHERE tenant_id=? AND actor_id=?",tenant,actor).first();
 need(Number.isSafeInteger(row?.n)&&row.n>=0,"export_count_unverified");return row.n;
}
async function listScoped(bucket,prefix){
 const result=await bucket.list({prefix,limit:100});
 need(result&&result.truncated===false&&!result.cursor&&Array.isArray(result.objects)&&result.objects.length<100,"export_inventory_truncated");
 need(result.objects.every(x=>typeof x?.key==="string"&&x.key.startsWith(prefix)&&uuid.test(x.key.slice(prefix.length))),"export_object_scope_conflict");
 return result.objects;
}
async function inventory(s){
 const counts={};for(const table of tables)counts[table]=await count(s.db,table,s.tenant,s.actor);
 const fences=await stmt(s.db,"SELECT count(*) AS n FROM ai_document_erasure_fences WHERE tenant_id=?",s.tenant).first();
 need(Number.isSafeInteger(fences?.n)&&fences.n>=0,"export_fence_count_unverified");
 const objects=await listScoped(s.bucket,"ai-exports/"+s.tenant+"/");
 return {ok:true,counts,erasureFences:fences.n,objects:objects.length};
}
async function execute(s,action,now){
 if(action==="export_inventory")return inventory(s);
 if(action==="export_evidence"){
  const drafts=await count(s.db,"ai_document_drafts",s.tenant,s.actor);
  const row=await stmt(s.db,"SELECT count(*) AS n FROM ai_document_drafts r JOIN ai_document_drafts p ON p.tenant_id=r.tenant_id AND p.actor_id=r.actor_id AND p.conversation_id=r.conversation_id AND p.message_id=r.previous_message_id WHERE r.tenant_id=? AND r.actor_id=? AND p.previous_message_id IS NULL",s.tenant,s.actor).first();
  need(Number.isSafeInteger(row?.n)&&row.n>=0,"export_revision_unverified");
  return {ok:true,drafts,linkedRevisions:row.n};
 }
 if(action==="export_qualify"){
  const before=await inventory(s);
  need(Object.values(before.counts).every(n=>n===0)&&before.erasureFences===0&&before.objects===0,"export_qualification_requires_empty");
  for(const table of tables){
   const result=await stmt(s.db,"DELETE FROM "+table+" WHERE tenant_id=? AND actor_id=?",s.tenant,s.actor).run();
   need(result?.success===true&&result?.meta?.changes===0,"export_write_qualification_failed");
  }
  await s.bucket.delete("ai-exports/"+s.tenant+"/"+crypto.randomUUID());
  const after=await inventory(s);
  need(Object.values(after.counts).every(n=>n===0)&&after.objects===0&&after.erasureFences===0,"export_write_qualification_residual");
  return {ok:true};
 }
 need(action==="export_cleanup"&&now>=s.deadline,"export_cleanup_not_expired");
 const prefix="ai-exports/"+s.tenant+"/",objects=await listScoped(s.bucket,prefix);
 for(const object of objects)await s.bucket.delete(object.key);
 const result=await s.db.batch(tables.map(table=>stmt(s.db,"DELETE FROM "+table+" WHERE tenant_id=? AND actor_id=?",s.tenant,s.actor)));
 need(Array.isArray(result)&&result.length===tables.length&&result.every(x=>x?.success===true),"export_cleanup_batch_unverified");
 const remaining=await inventory(s);
 need(Object.values(remaining.counts).every(n=>n===0)&&remaining.erasureFences===0&&remaining.objects===0,"export_cleanup_residuals");
 return {ok:true,deletedObjects:objects.length,deletedTables:tables.length,remaining};
}
async function emptyBody(request){
 const length=request.headers.get("content-length");if(length!==null&&length!=="0")return false;
 if(request.body===null)return true;
 const reader=request.body.getReader();
 try{const {done,value}=await reader.read();return done===true&&(!value||value.byteLength===0)}
 catch{return false}finally{void reader.cancel().catch(()=>{});reader.releaseLock()}
}
export async function handleAiExportStagingStorageControl(request,env,{fetchImpl=fetch,now=()=>Date.now(),report=()=>{}}={}){
 const action=request.headers.get("x-dock-rehearsal-action");
 if(env?.APP_ENV!=="staging"||request.url!==backendOrigin+AI_EXPORT_STORAGE_CONTROL_PATH||
    request.method!=="POST"||request.headers.get("origin")!==backendOrigin||
    !["export_inventory","export_evidence","export_cleanup","export_qualify"].includes(action)||
    !hex(request.headers.get("x-dock-rehearsal-control"))||request.headers.get("x-dock-rehearsal-control")!==env.DOCK_DOCUMENT_WINDOW_CONTROL)return deny();
 const current=now(),s=scope(env,current);if(!s)return deny();
 try{
  const gateway=createAccessProtectedGateway({workspaceOrigin:backendOrigin,teamOrigin:env.DOCK_STAGING_ACCESS_TEAM_ORIGIN,
   audience:env.DOCK_STAGING_ACCESS_AUD,fetchImpl,now,forward:async verified=>{
    if(!await emptyBody(verified))return deny();
    if(!hostedDocumentWindowOpen(env,current)&&action!=="export_cleanup")return deny();
    try{const result=await execute(s,action,current);report({event:"ai_export_staging_storage_control",action,outcome:"ok"});
     return Response.json(result,{headers:{"cache-control":"private, no-store","x-content-type-options":"nosniff"}});
    }catch(error){report({event:"ai_export_staging_storage_control",action,outcome:/^export_[a-z_]+$/.test(error?.message??"")?error.message:"storage_operation_failed"});return deny(409)}
   }});
  return await gateway.fetch(request);
 }catch{return deny()}
}
