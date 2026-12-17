/** Route-free synthetic PDF storage rehearsal. Never mount on a customer route.
 * The protected caller must attest actual binding IDs and private bucket policy.
 * All mutations are limited to one internally generated synthetic identity.
 */
import {Buffer} from "node:buffer";
import {createHash,randomUUID} from "node:crypto";
import {createAiExportD1Metadata} from "./ai-export-d1-metadata.js";
import {createAiExportR2Binding} from "./ai-export-r2-binding.js";
import {createAiPrivateObjectProvider} from "./ai-export-private-object-provider.js";
import {createPrivateAiExportStore} from "./ai-document-export-private-store.js";
import {createRevocationAwareAiExportStore} from "./ai-export-revocation-aware-store.js";
import {renderAiPdf} from "./ai-export-pdf-renderer.js";
import {hasExpectedAiExportSignature} from "./ai-export-artifact-signature.js";

const DATABASE="ee6ddc6b-9de7-43f5-97e8-39442f1d1135";
const BUCKET="bw-ai-exports-staging";
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const denial=reason=>({ok:false,reason,productionReady:false});
const check=(condition,reason)=>{if(!condition)throw Error(reason)};
export async function rehearsePrivateStagingPdf({env,authorized=false}={}){
 if(authorized!==true||env?.APP_ENV!=="staging"||env.AI_EXPORT_STAGING_ACCEPTANCE_ENABLED!=="true"||
    env.AI_EXPORT_STAGING_DATABASE_ID!==DATABASE||env.AI_EXPORT_STAGING_BUCKET!==BUCKET||
    !env.AI_EXPORT_DB||env.AI_EXPORT_DB===env.DB||env.EVIDENCE!=null||
    !env.EXPORTS||typeof env.AI_EXPORT_DB.prepare!=="function"||
    ["put","get","head","delete"].some(k=>typeof env.EXPORTS[k]!=="function"))
  return denial("isolated_staging_bindings_required");
 const db=env.AI_EXPORT_DB,bucket=env.EXPORTS;
 const id=randomUUID(),tenantId="synthetic-export-"+id,actorId="synthetic-actor-"+id;
 const conversationId="synthetic-thread-"+id,messageId="synthetic-message-"+id;
 const objectKey="ai-exports/"+tenantId+"/"+id;
 const fixture={documentType:"letter",title:"Thebe synthetic export",recipient:"Synthetic supplier",
  subject:"Test delivery",blocks:[{type:"paragraph",text:"Test amount P 100. No customer information."}],references:[]};
 const contentHash=digest(JSON.stringify(fixture));
 let now=Date.now(),active=true,attempted=false,expectedHash=null,success=false,reason="staging_roundtrip_failed";
 const clock=()=>now;
 const metadata=createAiExportD1Metadata({db,clock,makeId:()=>id});
 const r2=createAiExportR2Binding({binding:bucket,clock});
 const objects=createAiPrivateObjectProvider({bucket:BUCKET,putObject:r2.putObject,getObject:r2.getObject,clock});
 const store=createPrivateAiExportStore({metadata,objects,clock});
 const secured=createRevocationAwareAiExportStore({store,loadAuthorizedMessage:async input=>
   active&&input.tenantId===tenantId&&input.actorId===actorId&&input.conversationId===conversationId&&input.messageId===messageId
   ?{authorized:true,actorRole:"assistant",contentHash}:null});
 const scoped={id,tenantId,actorId,objectKey};
 const select=()=>db.prepare("SELECT id,tenant_id,actor_id,content_hash,object_key,status FROM ai_document_export_jobs WHERE id=? LIMIT 1").bind(id).first();
 try{
  const bytes=await renderAiPdf(fixture);
  check(hasExpectedAiExportSignature(bytes,"pdf"),"invalid_render");
  expectedHash=digest(bytes);
  check(!await select()&&!await bucket.head(objectKey),"synthetic_collision");
  attempted=true;
  await secured.create({tenantId,actorId,conversationId,messageId,contentHash,format:"pdf",documentType:"letter",createdAt:now,expiresAt:now+600000});
  await secured.complete({...scoped,format:"pdf",bytes});
  const own=await secured.readPrivate(scoped);
  check(Buffer.isBuffer(own)&&digest(own)===expectedHash,"private_roundtrip_failed");
  check(await secured.readPrivate({...scoped,tenantId:"foreign-tenant"})===null,"cross_tenant_read");
  check(await secured.readPrivate({...scoped,actorId:"foreign-actor"})===null,"cross_actor_read");
  active=false;
  check(await secured.readPrivate(scoped)===null,"revoked_source_read");
  active=true;
  now+=600001;
  check(await secured.readPrivate(scoped)===null,"expired_read");
  success=true;
 }catch{success=false}
 // Cleanup even if create/complete returned an ambiguous result. Never delete an
 // unexpected object or row. Exact random IDs are reserved only after collision checks.
 if(attempted){
  try{
   const row=await select();
   check(!row||(row.tenant_id===tenantId&&row.actor_id===actorId&&row.content_hash===contentHash&&
    (row.status==="queued"&&row.object_key===null||row.status==="completed"&&row.object_key===objectKey)),"cleanup_row_conflict");
   const blob=await bucket.head(objectKey);
   check(!blob||blob.customMetadata?.sha256===expectedHash,"cleanup_object_conflict");
   if(blob)await bucket.delete(objectKey);
   if(row){
    const deleted=await db.prepare("DELETE FROM ai_document_export_jobs WHERE id=? AND tenant_id=? AND actor_id=? AND content_hash=?").bind(id,tenantId,actorId,contentHash).run();
    check(deleted?.success===true&&deleted?.meta?.changes===1,"cleanup_delete_failed");
   }
   check(!await select()&&!await bucket.head(objectKey),"cleanup_residual");
  }catch{return denial("synthetic_cleanup_not_verified")}
 }
 if(!success)return denial(reason);
 return {ok:true,stagingOnly:true,syntheticOnly:true,pdfRoundtrip:true,tenantActorIsolation:true,revocation:true,expiry:true,cleanup:true,productionReady:false};
}
