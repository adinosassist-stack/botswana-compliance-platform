/** Unmounted, synthetic-only PDF download boundary for the existing private staging Worker.
 * No production route, provider call, public link or schema operation.
 * The caller must supply the real current session resolver, not request identity claims.
 */
import {Buffer} from "node:buffer";
import {createHash,randomUUID} from "node:crypto";
import {createStagingDocumentSource,stagingDraftsEnabled} from "../cloudflare/src/ai-export-staging-draft-source.js";
import {createAiExportD1Metadata} from "./ai-export-d1-metadata.js";
import {createAiExportR2Binding} from "./ai-export-r2-binding.js";
import {createAiPrivateObjectProvider} from "./ai-export-private-object-provider.js";
import {createPrivateAiExportStore} from "./ai-document-export-private-store.js";
import {createRevocationAwareAiExportStore} from "./ai-export-revocation-aware-store.js";
import {renderAiPdf} from "./ai-export-pdf-renderer.js";
import {hasExpectedAiExportSignature} from "./ai-export-artifact-signature.js";
import {exportDownloadHeaders} from "./ai-document-export-mime.js";
import {readGeneralAiJsonBody} from "../cloudflare/src/general-ai-request-body.js";
const BUCKET="bw-ai-exports-staging";
const DATABASE="ee6ddc6b-9de7-43f5-97e8-39442f1d1135";
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const deny=(status,error)=>new Response(JSON.stringify({error}),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
const id=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(v)&&!v.includes("..");
export async function handleStagingDraftPdf({request,env,authenticate,clock=()=>Date.now()}={}){
 if(!stagingDraftsEnabled(env)||env.THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED!=="true"||
    env.THEBE_GENERAL_AI_DOCUMENTS_ENABLED!=="true"||env.AI_EXPORT_STAGING_DATABASE_ID!==DATABASE||
    env.AI_EXPORT_STAGING_BUCKET!==BUCKET||!env.AI_EXPORT_DB?.prepare||env.AI_EXPORT_DB===env.DB||
    !env.EXPORTS||env.EXPORTS===env.EVIDENCE||["put","get","head","delete"].some(k=>typeof env.EXPORTS[k]!=="function")||
    typeof authenticate!=="function")return deny(404,"feature_disabled");
 if(new URL(request.url).pathname!=="/api/ai/exports/staging-pdf"||new URL(request.url).search)return deny(404,"not_found");
 if(request.method!=="POST")return deny(405,"method_not_allowed");
 let origin;
 try{origin=new URL(env.PUBLIC_ORIGIN).origin}catch{return deny(403,"origin_failed")}
 if(new URL(request.url).origin!==origin||request.headers.get("origin")!==origin)return deny(403,"origin_failed");
 async function identity(){
  const current=await authenticate(request,env);
  if(!current||!current.csrf_token||request.headers.get("x-csrf-token")!==current.csrf_token)return null;
  try{createStagingDocumentSource({env,auth:current,clock});return current}catch{return null}
 }
 let auth;
 try{auth=await identity()}catch{return deny(503,"auth_unavailable")}
 if(!auth)return deny(403,"unauthorized");
 const parsed=await readGeneralAiJsonBody(request,2048);
 if(!parsed.ok)return deny(parsed.status,parsed.error);
 const body=parsed.value;
 if(!body||Object.keys(body).sort().join(",")!=="conversationId,messageId"||!id(body.conversationId)||!id(body.messageId))return deny(400,"invalid_draft_reference");
 const {conversationId,messageId}=body,tenantId=auth.tenant_id,actorId=auth.user_id;
 const load=async(input)=>{
  if(input.tenantId!==tenantId||input.actorId!==actorId||input.conversationId!==conversationId||input.messageId!==messageId)return null;
  const current=await identity();
  if(current?.tenant_id!==tenantId||current?.user_id!==actorId)return null;
  const document=await createStagingDocumentSource({env,auth:current,clock}).read(conversationId,messageId);
  return document?{authorized:true,actorRole:"assistant",contentHash:digest(JSON.stringify(document)),document}:null;
 };
 let source;
 try{source=await load({tenantId,actorId,conversationId,messageId})}catch{return deny(503,"draft_unavailable")}
 if(!source)return deny(404,"not_found");
 try{
  const limit=await env.GENERAL_AI_RATE_LIMITER?.limit({key:"staging-pdf:"+tenantId+":"+actorId});
  if(limit?.success!==true)return deny(429,"rate_limit_exceeded");
 }catch{return deny(503,"rate_limit_unavailable")}
 const jobId=randomUUID(),objectKey="ai-exports/"+tenantId+"/"+jobId;
 const scoped={id:jobId,tenantId,actorId,objectKey};
 const db=env.AI_EXPORT_DB,bucket=env.EXPORTS;
 const metadata=createAiExportD1Metadata({db,clock,makeId:()=>jobId});
 const r2=createAiExportR2Binding({binding:bucket,clock});
 const objects=createAiPrivateObjectProvider({bucket:BUCKET,putObject:r2.putObject,getObject:r2.getObject,clock});
 const store=createRevocationAwareAiExportStore({store:createPrivateAiExportStore({metadata,objects,clock}),loadAuthorizedMessage:load});
 const select=()=>db.prepare("SELECT tenant_id,actor_id,content_hash,status,object_key FROM ai_document_export_jobs WHERE id=? LIMIT 1").bind(jobId).first();
 let attempted=false,hash=null,download=null,cleanupOk=true;
 try{
  const bytes=await renderAiPdf(source.document);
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
 if(!cleanupOk)return deny(503,"synthetic_cleanup_not_verified");
 if(!download)return deny(503,"pdf_unavailable");
 try{
  const current=await load({tenantId,actorId,conversationId,messageId});
  if(current?.contentHash!==source.contentHash)return deny(403,"source_access_revoked");
 }catch{return deny(503,"auth_unavailable")}
 return new Response(new Uint8Array(download),{status:200,headers:exportDownloadHeaders("pdf",source.document.title)});
}
