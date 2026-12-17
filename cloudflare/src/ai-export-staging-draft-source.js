/** Staging-only server-owned structured draft source. No route, migration or deploy. */
import {validateAiDocumentModel} from "../../shared/ai-document-model.js";
const database="ee6ddc6b-9de7-43f5-97e8-39442f1d1135";
const id=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(v)&&!v.includes("..");
const duration=3600000;
export function stagingDraftsEnabled(env){
 return env?.APP_ENV==="staging"&&env?.THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED==="true";
}
export function createStagingDocumentSource({env,auth,clock=()=>Date.now(),makeId=()=>crypto.randomUUID()}={}){
 if(!stagingDraftsEnabled(env)||env?.AI_EXPORT_STAGING_DATABASE_ID!==database||
    !env.AI_EXPORT_DB?.prepare||env.AI_EXPORT_DB===env.DB||
    !id(auth?.tenant_id)||!id(auth?.user_id)||
    auth.tenant_id!==env.DOCK_RESEARCH_FIXTURE_TENANT_ID||
    auth.user_id!==env.DOCK_RESEARCH_FIXTURE_USER_ID||
    typeof auth.email!=="string"||!auth.email.endsWith(".invalid"))
  throw Error("isolated_synthetic_draft_source_required");
 const db=env.AI_EXPORT_DB,tenant=auth.tenant_id,actor=auth.user_id;
 async function read(conversationId,messageId){
  if(!id(conversationId)||!id(messageId))return null;
  const now=clock();
  if(!Number.isSafeInteger(now)||now<0)return null;
  const row=await db.prepare("SELECT tenant_id,actor_id,conversation_id,message_id,document_json,expires_at FROM ai_document_drafts_staging WHERE tenant_id=? AND actor_id=? AND conversation_id=? AND message_id=? AND expires_at>? LIMIT 1").bind(tenant,actor,conversationId,messageId,now).first();
  if(!row||row.tenant_id!==tenant||row.actor_id!==actor||row.conversation_id!==conversationId||row.message_id!==messageId||row.expires_at<=now)return null;
  try{const parsed=validateAiDocumentModel(JSON.parse(row.document_json));return parsed.ok?parsed.value:null}catch{return null}
 }
 return Object.freeze({
  async read(conversationId,messageId){return read(conversationId,messageId)},
  async save(document,previous=null){
   const validated=validateAiDocumentModel(document);
   if(!validated.ok)throw Error("invalid_document");
   const conversationId=previous?.conversationId??makeId(),messageId=makeId();
   const previousMessageId=previous?.messageId??null;
   if(!id(conversationId)||!id(messageId)||previousMessageId!==null&&!id(previousMessageId))throw Error("invalid_draft_id");
   if(previous!==null&&!await read(conversationId,previousMessageId))throw Error("draft_not_found");
   const now=clock();
   if(!Number.isSafeInteger(now)||now<0||!Number.isSafeInteger(now+duration))throw Error("invalid_clock");
   const serialized=JSON.stringify(validated.value);
   if(serialized.length>260000)throw Error("document_too_large");
   const result=await db.prepare("INSERT INTO ai_document_drafts_staging(tenant_id,actor_id,conversation_id,message_id,previous_message_id,document_json,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)").bind(tenant,actor,conversationId,messageId,previousMessageId,serialized,now,now+duration).run();
   if(result?.success!==true||result?.meta?.changes!==1)throw Error("draft_write_failed");
   return {conversationId,messageId};
  }
 });
}
