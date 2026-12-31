/** Call only inside the existing approved tenant deletion claim, after legal
 * hold checks. Never delete by prefix, never access core/evidence storage.
 * The independent retention sweep drains rows; a verified private lifecycle
 * backstop and interruption/backup qualification are still activation gates. */
import {productionExportStorageReady,PRODUCTION_PDF_ORIGIN} from "./ai-export-production-storage-profile.js";
const DRAIN_MS=11*60*1000;
const validTenant=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(v)&&!v.includes("..");
const productionConfigured=env=>env?.THEBE_AI_PRODUCTION_PDF_ENABLED==="true"||
 env?.THEBE_AI_PRODUCTION_RETENTION_ENABLED==="true"||!!env?.AI_EXPORT_PRODUCTION_DATABASE_ID||
 !!env?.AI_EXPORT_PRODUCTION_BUCKET||
 (env?.APP_ENV==="production"||env?.PUBLIC_ORIGIN===PRODUCTION_PDF_ORIGIN)&&
 (!!env?.AI_EXPORT_DB||!!env?.EXPORTS||env?.THEBE_AI_EXPORTS_ENABLED==="true");
export async function checkpointProductionDocumentErasure({env,tenantId,clock=()=>Date.now()}={}){
 // Preserve current core-only deletion; a partial profile must fail closed.
 if(!productionConfigured(env))return {enabled:false,done:true};
 if(!productionExportStorageReady(env)||env.THEBE_AI_PRODUCTION_RETENTION_ENABLED!=="true"||!validTenant(tenantId))
  throw Error("ai_document_erasure_unverified");
 const db=env.AI_EXPORT_DB,now=clock();
 if(!Number.isSafeInteger(now)||now<0||!Number.isSafeInteger(now+DRAIN_MS))throw Error("ai_document_erasure_unverified");
 const written=await db.prepare("INSERT INTO ai_document_erasure_fences(tenant_id,fenced_at) VALUES(?,?) ON CONFLICT(tenant_id) DO NOTHING").bind(tenantId,now).run();
 if(written?.success!==true||![0,1].includes(written.meta?.changes))throw Error("ai_document_erasure_unverified");
 const fence=await db.prepare("SELECT tenant_id,fenced_at FROM ai_document_erasure_fences WHERE tenant_id=? LIMIT 1").bind(tenantId).first();
 if(fence?.tenant_id!==tenantId||!Number.isSafeInteger(fence.fenced_at)||fence.fenced_at<0||fence.fenced_at>now)
  throw Error("ai_document_erasure_unverified");
 // Allow the 10-minute export job lease plus the retention grace to drain.
 // Repeated calls never move the fence timestamp or re-enable writes.
 if(now-fence.fenced_at<DRAIN_MS)return {enabled:true,done:false};
 for(const table of ["ai_document_drafts","ai_document_export_jobs","ai_document_export_quota"]){
  const row=await db.prepare("SELECT tenant_id FROM "+table+" WHERE tenant_id=? LIMIT 1").bind(tenantId).first();
  if(row!==null&&row!==undefined){
   if(row.tenant_id!==tenantId)throw Error("ai_document_erasure_unverified");
   return {enabled:true,done:false};
  }
 }
 const prefix="ai-exports/"+tenantId+"/";
 const listed=await env.EXPORTS.list({prefix,limit:1});
 if(!Array.isArray(listed?.objects)||listed.objects.length>1||typeof listed.truncated!=="boolean"||
  listed.objects.some(o=>typeof o?.key!=="string"||!o.key.startsWith(prefix))||
  (listed.truncated&&listed.objects.length===0))throw Error("ai_document_erasure_unverified");
 return {enabled:true,done:listed.objects.length===0&&!listed.truncated};
}
