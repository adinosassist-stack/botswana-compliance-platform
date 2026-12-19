/** Unmounted production PDF composition; never register without release approval.
 * The existing live session resolver is the sole authority for identity. This
 * candidate supports the approved root transport as well as the exact direct path.
 * No provider request, public link, scheduling or production operation occurs here.
 */
import {Buffer} from "node:buffer";
import {createHash,randomUUID} from "node:crypto";
import {createProductionDocumentSource,productionDocumentProfileReady,productionOwner,productionDraftReference,PRODUCTION_PDF_ORIGIN,PRODUCTION_PDF_PATH,PRODUCTION_EXPORT_BUCKET} from "../cloudflare/src/ai-export-production-draft-source.js";
import {createAiExportD1Quota} from "./ai-export-atomic-quota.js";
import {createAiExportD1Metadata} from "./ai-export-d1-metadata.js";
import {createAiExportR2Binding} from "./ai-export-r2-binding.js";
import {createAiPrivateObjectProvider} from "./ai-export-private-object-provider.js";
import {createPrivateAiExportStore} from "./ai-document-export-private-store.js";
import {createRevocationAwareAiExportStore} from "./ai-export-revocation-aware-store.js";
import {hasExpectedAiExportSignature} from "./ai-export-artifact-signature.js";
import {exportDownloadHeaders} from "./ai-document-export-mime.js";
import {readGeneralAiJsonBody} from "../cloudflare/src/general-ai-request-body.js";
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const deny=(status,error)=>new Response(JSON.stringify({error}),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
// Only the sanctioned direct, path-prefix and root-tunnel encodings are admitted.
function exactRoute(url){
 if(url.origin!==PRODUCTION_PDF_ORIGIN)return false;
 if(url.pathname===PRODUCTION_PDF_PATH||url.pathname==="/__thebe_api/ai/exports/pdf")return !url.search;
 return url.pathname==="/"&&[...url.searchParams].length===1&&
  url.searchParams.get("__thebe_api_path")===PRODUCTION_PDF_PATH;
}
export async function handleProductionDraftPdf({request,env,authenticate,clock=()=>Date.now(),
 renderPdf=async model=>(await import("./ai-export-pdf-renderer.js")).renderAiPdf(model)}={}){
 if(!productionDocumentProfileReady(env,clock())||typeof authenticate!=="function"||
    typeof renderPdf!=="function")return deny(404,"feature_disabled");
 if(!request||!exactRoute(new URL(request.url)))return deny(404,"not_found");
 if(request.method!=="POST")return deny(405,"method_not_allowed");
 if(request.headers.get("origin")!==PRODUCTION_PDF_ORIGIN)return deny(403,"origin_failed");
 async function identity(){
  const current=await authenticate(request,env);
  if(!productionOwner(current)||request.headers.get("x-csrf-token")!==current.csrf_token)return null;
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
  const document=await createProductionDocumentSource({env,auth:current,readCurrentAuth:identity,clock}).read(conversationId,messageId);
  return document?{authorized:true,actorRole:"assistant",contentHash:digest(JSON.stringify(document)),document}:null;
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
 const jobId=randomUUID(),objectKey="ai-exports/"+tenantId+"/"+jobId;
 const scoped={id:jobId,tenantId,actorId,objectKey};
 const db=env.AI_EXPORT_DB,bucket=env.EXPORTS;
 const metadata=createAiExportD1Metadata({db,clock,makeId:()=>jobId});
 const r2=createAiExportR2Binding({binding:bucket,clock});
 const objects=createAiPrivateObjectProvider({bucket:PRODUCTION_EXPORT_BUCKET,putObject:r2.putObject,getObject:r2.getObject,clock});
 const store=createRevocationAwareAiExportStore({store:createPrivateAiExportStore({metadata,objects,clock}),loadAuthorizedMessage:load});
 const select=()=>db.prepare("SELECT tenant_id,actor_id,content_hash,status,object_key FROM ai_document_export_jobs WHERE id=? LIMIT 1").bind(jobId).first();
 let attempted=false,hash=null,download=null,cleanupOk=true;
 try{
  const current=await load({tenantId,actorId,conversationId,messageId});
  if(current?.contentHash!==source.contentHash)throw Error("source_access_revoked");
  const bytes=await renderPdf(source.document);
  if(!hasExpectedAiExportSignature(bytes,"pdf"))throw Error("invalid_pdf");
  hash=digest(bytes);
  if(await select()||await bucket.head(objectKey))throw Error("collision");
  attempted=true;
  const now=clock();
  await store.create({tenantId,actorId,conversationId,messageId,contentHash:source.contentHash,format:"pdf",documentType:source.document.documentType,createdAt:now,expiresAt:now+600000});
  await store.complete({...scoped,format:"pdf",bytes});
  const privateBytes=await store.readPrivate(scoped);
  if(Buffer.isBuffer(privateBytes)&&digest(privateBytes)===hash)download=privateBytes;
 }catch{download=null}
 if(attempted){
  try{
   const row=await select(),blob=await bucket.head(objectKey);
   if(row&&(row.tenant_id!==tenantId||row.actor_id!==actorId||row.content_hash!==source.contentHash||
      !(row.status==="queued"&&row.object_key===null||row.status==="completed"&&row.object_key===objectKey)))throw Error("row_conflict");
   if(blob&&blob.customMetadata?.sha256!==hash)throw Error("object_conflict");
   if(blob)await bucket.delete(objectKey);
   if(row){
    const result=await db.prepare("DELETE FROM ai_document_export_jobs WHERE id=? AND tenant_id=? AND actor_id=? AND content_hash=?").bind(jobId,tenantId,actorId,source.contentHash).run();
    if(result?.success!==true||result?.meta?.changes!==1)throw Error("cleanup_failed");
   }
   if(await select()||await bucket.head(objectKey))throw Error("cleanup_residual");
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
