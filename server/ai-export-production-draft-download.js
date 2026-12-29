/** Production PDF composition; never activate without release approval.
 * The existing live session resolver is the sole authority for identity. This
 * candidate supports the approved root transport as well as the exact direct path.
 * No provider request, public link, or production operation is performed by source review.
 */
import {createProductionDocumentSource,createCompatibleStagingDocumentSource,productionDocumentProfileReady,productionOwner,productionDraftReference,PRODUCTION_PDF_ORIGIN,PRODUCTION_PDF_PATH} from "../cloudflare/src/ai-export-production-draft-source.js";
import {compatibleStagingPdfReady,compatibleStagingOwner,COMPATIBLE_STAGING_ORIGIN,COMPATIBLE_STAGING_PDF_PATH} from "../cloudflare/src/ai-export-compatible-staging-context.js";
import {createAiExportD1Quota} from "./ai-export-atomic-quota.js";
import {exportDownloadHeaders} from "./ai-document-export-mime.js";
import {readGeneralAiJsonBody} from "../cloudflare/src/general-ai-request-body.js";
const MAX_PDF=4*1024*1024;
const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",typeof value==="string"?new TextEncoder().encode(value):value)),v=>v.toString(16).padStart(2,"0")).join("");
const validPdf=bytes=>bytes instanceof Uint8Array&&bytes.byteLength>=8&&bytes.byteLength<=MAX_PDF&&bytes[0]===37&&bytes[1]===80&&bytes[2]===68&&bytes[3]===70&&bytes[4]===45;
const changed=result=>result?.success===true&&result?.meta?.changes===1;
const deny=(status,error)=>new Response(JSON.stringify({error}),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
// Only the sanctioned direct, path-prefix and root-tunnel encodings are admitted.
function exactRoute(url){
 if(url.origin!==PRODUCTION_PDF_ORIGIN)return false;
 if(url.pathname===PRODUCTION_PDF_PATH||url.pathname==="/__thebe_api/ai/exports/pdf")return !url.search;
 return url.pathname==="/"&&[...url.searchParams].length===1&&
  url.searchParams.get("__thebe_api_path")===PRODUCTION_PDF_PATH;
}
export function handleProductionDraftPdf(options){
 return handleDraftPdf(options,{ready:productionDocumentProfileReady,route:exactRoute,origin:PRODUCTION_PDF_ORIGIN,
  owner:(_env,auth)=>productionOwner(auth),createSource:createProductionDocumentSource});
}
export function handleCompatibleStagingDraftPdf(options){
 return handleDraftPdf(options,{ready:compatibleStagingPdfReady,origin:COMPATIBLE_STAGING_ORIGIN,
  route:url=>url.origin===COMPATIBLE_STAGING_ORIGIN&&url.pathname===COMPATIBLE_STAGING_PDF_PATH&&!url.search,
  owner:(env,auth)=>productionOwner(auth)&&compatibleStagingOwner(env,auth),createSource:createCompatibleStagingDocumentSource});
}
async function handleDraftPdf({request,env,authenticate,clock=()=>Date.now(),
 renderPdf=async model=>(await import("./ai-export-production-pdf-renderer.js")).renderProductionAiPdf(model)}={},
 {ready,route,origin,owner,createSource}){
 if(!ready(env,clock())||typeof authenticate!=="function"||
    typeof renderPdf!=="function")return deny(404,"feature_disabled");
 if(!request||!route(new URL(request.url)))return deny(404,"not_found");
 if(request.method!=="POST")return deny(405,"method_not_allowed");
 if(request.headers.get("origin")!==origin)return deny(403,"origin_failed");
 async function identity(){
  const current=await authenticate(request,env);
  if(!owner(env,current)||request.headers.get("x-csrf-token")!==current.csrf_token)return null;
  return current;
 }
 let auth;
 try{auth=await identity()}catch{return deny(503,"auth_unavailable")}
 if(!auth)return deny(403,"unauthorized");
 const parsed=await readGeneralAiJsonBody(request,2048);
 if(!parsed.ok)return deny(parsed.status,parsed.error);
 const body=parsed.value;
 if(!productionDraftReference(body))return deny(400,"invalid_draft_reference");
 const {conversationId,messageId}=body,tenantId=auth.tenant_id,actorId=auth.user_id;
 const load=async(input)=>{
  if(input.tenantId!==tenantId||input.actorId!==actorId||input.conversationId!==conversationId||input.messageId!==messageId)return null;
  const current=await identity();
  if(current?.tenant_id!==tenantId||current?.user_id!==actorId)return null;
  const document=await createSource({env,auth:current,readCurrentAuth:identity,clock}).read(conversationId,messageId);
  return document?{authorized:true,actorRole:"assistant",contentHash:await digest(JSON.stringify(document)),document}:null;
 };
 let source;
 try{source=await load({tenantId,actorId,conversationId,messageId})}catch{return deny(503,"draft_unavailable")}
 if(!source)return deny(404,"not_found");
 try{
  const limit=await env.GENERAL_AI_RATE_LIMITER?.limit({key:"document-pdf:"+tenantId+":"+actorId});
  if(limit?.success!==true)return deny(429,"rate_limit_exceeded");
 }catch{return deny(503,"rate_limit_unavailable")}
 // Admission is charged even when rendering fails, limiting expensive retries.
 let admission;
 try{admission=await createAiExportD1Quota({db:env.AI_EXPORT_DB,enabled:true,clock,maxPerHour:6}).admit({authenticated:true,workspaceMember:true,tenantId,actorId})}catch{return deny(503,"quota_unavailable")}
 if(admission?.allowed!==true)return deny(admission?.reason==="rate_limited"?429:503,admission?.reason==="rate_limited"?"export_quota_exceeded":"quota_unavailable");
 const jobId=crypto.randomUUID(),objectKey="ai-exports/"+tenantId+"/"+jobId;
 const db=env.AI_EXPORT_DB,bucket=env.EXPORTS;
 const select=()=>db.prepare("SELECT tenant_id,actor_id,content_hash,status,object_key,expires_at FROM ai_document_export_jobs WHERE id=? LIMIT 1").bind(jobId).first();
 let attempted=false,hash=null,download=null,cleanupOk=true;
 try{
  const current=await load({tenantId,actorId,conversationId,messageId});
  if(current?.contentHash!==source.contentHash)throw Error("source_access_revoked");
  const bytes=await renderPdf(source.document);
  if(!validPdf(bytes))throw Error("invalid_pdf");
  hash=await digest(bytes);
  if((await load({tenantId,actorId,conversationId,messageId}))?.contentHash!==source.contentHash)throw Error("source_access_revoked");
  if(await select()||await bucket.head(objectKey))throw Error("collision");
  const now=clock(),expiresAt=now+600000;
  const inserted=await db.prepare("INSERT INTO ai_document_export_jobs(id,tenant_id,actor_id,conversation_id,message_id,content_hash,format,document_type,status,created_at,expires_at) VALUES(?,?,?,?,?,?,'pdf',?,'queued',?,?)").bind(jobId,tenantId,actorId,conversationId,messageId,source.contentHash,source.document.documentType,now,expiresAt).run();
  if(!changed(inserted))throw Error("job_insert_failed");
  attempted=true;
  if(clock()>=expiresAt||(await load({tenantId,actorId,conversationId,messageId}))?.contentHash!==source.contentHash)throw Error("source_access_revoked");
  await bucket.put(objectKey,bytes,{customMetadata:{expiresAt:String(expiresAt),sha256:hash}});
  if(!changed(await db.prepare("UPDATE ai_document_export_jobs SET status='completed',object_key=? WHERE id=? AND tenant_id=? AND actor_id=? AND status='queued' AND expires_at>?").bind(objectKey,jobId,tenantId,actorId,clock()).run()))throw Error("job_update_failed");
  if((await load({tenantId,actorId,conversationId,messageId}))?.contentHash!==source.contentHash)throw Error("source_access_revoked");
  const stored=await bucket.get(objectKey);
  if(!stored||!Number.isSafeInteger(stored.size)||stored.size!==bytes.byteLength||
    stored.customMetadata?.sha256!==hash||stored.customMetadata?.expiresAt!==String(expiresAt)||clock()>=expiresAt)throw Error("object_invalid");
  const privateBytes=new Uint8Array(await stored.arrayBuffer());
  if(privateBytes.byteLength===stored.size&&validPdf(privateBytes)&&await digest(privateBytes)===hash)download=privateBytes;
 }catch{download=null}
 if(attempted){
  try{
   const row=await select(),blob=await bucket.head(objectKey);
   if(row&&(row.tenant_id!==tenantId||row.actor_id!==actorId||row.content_hash!==source.contentHash||
      !(row.status==="queued"&&row.object_key===null||row.status==="completed"&&row.object_key===objectKey)))throw Error("row_conflict");
   if(blob&&blob.customMetadata?.sha256!==hash)throw Error("object_conflict");
   if(blob)await bucket.delete(objectKey);
   if(await bucket.head(objectKey))throw Error("object_cleanup_failed");
   if(row&&!changed(await db.prepare("DELETE FROM ai_document_export_jobs WHERE id=? AND tenant_id=? AND actor_id=? AND content_hash=?").bind(jobId,tenantId,actorId,source.contentHash).run()))throw Error("cleanup_failed");
   if(await select())throw Error("cleanup_residual");
  }catch{cleanupOk=false}
 }
 if(!cleanupOk)return deny(503,"export_cleanup_not_verified");
 if(!download)return deny(503,"pdf_unavailable");
 try{
  const current=await load({tenantId,actorId,conversationId,messageId});
  if(current?.contentHash!==source.contentHash)return deny(403,"source_access_revoked");
 }catch{return deny(503,"auth_unavailable")}
 return new Response(new Uint8Array(download),{status:200,headers:exportDownloadHeaders("pdf",source.document.title)});
}
