/** Production PDF adapter; remains disabled until separate release and storage approval.
 * A separately reviewed deployment profile must attest the actual private resource
 * identities; the names and UUID checks below are defense in depth, not attestation.
 */
import {validateAiDocumentModel} from "../../shared/ai-document-model.js";
import {generalAiBudgetProfileReady} from "./general-ai-shared-budget.js";
import {productionExportStorageReady,PRODUCTION_PDF_ORIGIN,PRODUCTION_EXPORT_BUCKET} from "./ai-export-production-storage-profile.js";
export {productionExportStorageReady,PRODUCTION_PDF_ORIGIN,PRODUCTION_EXPORT_BUCKET};
export const PRODUCTION_PDF_PATH="/api/ai/exports/pdf";
export const PRODUCTION_DRAFT_LIFETIME_MS=60*60*1000;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const id=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(v)&&!v.includes("..");
const refId=v=>typeof v==="string"&&uuid.test(v);
const nowValid=v=>Number.isSafeInteger(v)&&v>=0&&Number.isSafeInteger(v+PRODUCTION_DRAFT_LIFETIME_MS);
export function productionDocumentProfileReady(env,now=Date.now()){
 return productionExportStorageReady(env)&&
   env.THEBE_AI_EXPORTS_ENABLED==="true"&&env.THEBE_GENERAL_AI_ENABLED==="true"&&
   env.THEBE_GENERAL_AI_DOCUMENTS_ENABLED==="true"&&env.THEBE_AI_PRODUCTION_PDF_ENABLED==="true"&&
   env.THEBE_AI_PRODUCTION_RETENTION_ENABLED==="true"&&
   typeof env.GENERAL_AI_RATE_LIMITER?.limit==="function"&&
   (env.THEBE_GENERAL_AI_MODEL_PROVIDER??"openai")==="openai"&&
   typeof env.OPENAI_API_KEY==="string"&&env.OPENAI_API_KEY.trim().length>0&&generalAiBudgetProfileReady(env,now);
}
export function productionOwner(auth){
 return auth?.role==="owner"&&id(auth.tenant_id)&&id(auth.user_id)&&
   typeof auth.csrf_token==="string"&&auth.csrf_token.length>0;
}
const sameOwner=(a,b)=>productionOwner(a)&&productionOwner(b)&&a.tenant_id===b.tenant_id&&
 a.user_id===b.user_id&&a.csrf_token===b.csrf_token;
export function productionDraftReference(ref){
 return !!ref&&typeof ref==="object"&&!Array.isArray(ref)&&
   Object.keys(ref).sort().join(",")==="conversationId,messageId"&&refId(ref.conversationId)&&refId(ref.messageId);
}
/** readCurrentAuth must re-resolve the actual authenticated request using the
 * existing active membership + live session-generation checks, not request JSON.
 * Initial cohort is owners only. Each draft is private to its creator.
 */
export function createProductionDocumentSource(options){
 return createDocumentSource(options,productionDocumentProfileReady,productionOwnerForProfile);
}
const productionOwnerForProfile=(_env,auth)=>productionOwner(auth);
function createDocumentSource({env,auth,readCurrentAuth,clock=()=>Date.now(),makeId=()=>crypto.randomUUID()}={},ready,owner){
 if(!ready(env,clock())||!owner(env,auth)||typeof readCurrentAuth!=="function")
  throw Error("production_document_source_unavailable");
 const db=env.AI_EXPORT_DB;
 const initial={tenant_id:auth.tenant_id,user_id:auth.user_id,role:auth.role,csrf_token:auth.csrf_token};
 const tenant=initial.tenant_id,actor=initial.user_id;
 async function active(){
  if(!ready(env,clock()))return false;
  try{
   const current=await readCurrentAuth();
   if(!owner(env,current)||!sameOwner(initial,current))return false;
   return !await db.prepare("SELECT tenant_id FROM ai_document_erasure_fences WHERE tenant_id=? LIMIT 1").bind(tenant).first();
  }catch{return false}
 }
 async function read(conversationId,messageId){
  if(!productionDraftReference({conversationId,messageId})||!await active())return null;
  const now=clock();if(!nowValid(now))return null;
  const row=await db.prepare("SELECT tenant_id,actor_id,conversation_id,message_id,document_json,expires_at FROM ai_document_drafts WHERE tenant_id=? AND actor_id=? AND conversation_id=? AND message_id=? AND expires_at>? LIMIT 1").bind(tenant,actor,conversationId,messageId,now).first();
  if(!row||row.tenant_id!==tenant||row.actor_id!==actor||row.conversation_id!==conversationId||
     row.message_id!==messageId||!Number.isSafeInteger(row.expires_at)||row.expires_at<=clock()||!await active())return null;
  try{
   const checked=validateAiDocumentModel(JSON.parse(row.document_json));
   return checked.ok&&checked.value.documentType!=="presentation"?checked.value:null;
  }catch{return null}
 }
 return Object.freeze({read,isActive:active,async save(model,previous=null){
  const checked=validateAiDocumentModel(model);
  if(!checked.ok||checked.value.documentType==="presentation")throw Error("invalid_pdf_document");
  if(previous!==null&&!productionDraftReference(previous))throw Error("invalid_draft_reference");
  if(!await active())throw Error("document_access_revoked");
  if(previous!==null&&!await read(previous.conversationId,previous.messageId))throw Error("draft_not_found");
  // Exercise the exact bounded renderer before committing a draft. Reject
  // unsupported glyphs or layout instead of offering an unusable PDF download.
  // The ephemeral bytes are neither persisted nor returned by authoring.
  await (await import("../../server/ai-export-production-pdf-renderer.js")).renderProductionAiPdf(checked.value);
  const conversationId=previous?.conversationId??makeId(),messageId=makeId(),now=clock();
  if(!productionDraftReference({conversationId,messageId})||conversationId===messageId||
     !nowValid(now))throw Error("invalid_draft_identity");
  const serialized=JSON.stringify(checked.value);
  if(serialized.length>260000)throw Error("document_too_large");
  if(!await active())throw Error("document_access_revoked");
  // An expired/deleted parent cannot generate a fresh revision through a race.
  const result=previous===null?
   await db.prepare("INSERT INTO ai_document_drafts(tenant_id,actor_id,conversation_id,message_id,previous_message_id,document_json,created_at,expires_at) VALUES(?,?,?,?,NULL,?,?,?)")
    .bind(tenant,actor,conversationId,messageId,serialized,now,now+PRODUCTION_DRAFT_LIFETIME_MS).run():
   await db.prepare("INSERT INTO ai_document_drafts(tenant_id,actor_id,conversation_id,message_id,previous_message_id,document_json,created_at,expires_at) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM ai_document_drafts WHERE tenant_id=? AND actor_id=? AND conversation_id=? AND message_id=? AND expires_at>?)")
    .bind(tenant,actor,conversationId,messageId,previous.messageId,serialized,now,now+PRODUCTION_DRAFT_LIFETIME_MS,tenant,actor,conversationId,previous.messageId,now).run();
  if(result?.success!==true||result?.meta?.changes!==1)throw Error("draft_write_failed");
  if(!await active()){
   try{await db.prepare("DELETE FROM ai_document_drafts WHERE tenant_id=? AND actor_id=? AND conversation_id=? AND message_id=?").bind(tenant,actor,conversationId,messageId).run()}catch{}
   throw Error("document_access_revoked");
  }
  return {conversationId,messageId};
 }});
}
/** Exact-source authoring seam for the future production General AI composer.
 * Never accept a browser-supplied prior document. The caller must preserve the
 * existing provider admission and accounting gates before invoking the model.
 */
export function prepareProductionDocumentAuthoring(options){
 return prepareDocumentAuthoring(options,productionDocumentProfileReady,productionOwnerForProfile,createProductionDocumentSource);
}
async function prepareDocumentAuthoring({env,auth,readCurrentAuth,body,clock}={},ready,owner,createSource){
 if(!ready(env,clock?clock():Date.now()))return {ok:false,status:404,error:"documents_disabled"};
 if(!owner(env,auth))return {ok:false,status:403,error:"owner_required"};
 if(!body||body.documentMode!==true||body.previousDocument!=null||
    (body.previousDraft!=null&&!productionDraftReference(body.previousDraft)))
  return {ok:false,status:400,error:"persisted_draft_required"};
 try{
  const source=createSource({env,auth,readCurrentAuth,clock});
  if(!await source.isActive())return {ok:false,status:403,error:"document_access_revoked"};
  const previous=body.previousDraft??null;
  const previousDocument=previous?await source.read(previous.conversationId,previous.messageId):null;
  if(previous&&!previousDocument)return {ok:false,status:404,error:"draft_not_found"};
  return {ok:true,source,previous,previousDocument};
 }catch{return {ok:false,status:503,error:"draft_storage_unavailable"}}
}
