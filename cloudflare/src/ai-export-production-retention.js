/** Bounded expiration on the existing scheduled Worker. No production
 * mutations run without the dedicated resource profile AND retention gate.
 * Cleanup is independent of authoring/price gates so disabling exports does
 * not strand customer data. A private R2 lifecycle backstop remains required. */
import {productionExportStorageReady} from "./ai-export-production-storage-profile.js";
const BATCH=20,HOUR=3600000,LEASE_GRACE=60000;
const validId=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(v)&&!v.includes("..");
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const resultOk=r=>r?.success===true&&Number.isInteger(r.meta?.changes)&&r.meta.changes>=0&&r.meta.changes<=BATCH;
export async function sweepProductionDocumentRetention({env,clock=()=>Date.now()}={}){
 if(env?.THEBE_AI_PRODUCTION_RETENTION_ENABLED!=="true"||!productionExportStorageReady(env))return {enabled:false};
 const now=clock();
 if(!Number.isSafeInteger(now)||now<HOUR+LEASE_GRACE)throw Error("retention_clock_invalid");
 const db=env.AI_EXPORT_DB,bucket=env.EXPORTS,before=now-LEASE_GRACE;
 const rows=await db.prepare("SELECT id,tenant_id,actor_id,status,object_key,expires_at FROM ai_document_export_jobs WHERE expires_at<=? ORDER BY expires_at,id LIMIT ?").bind(before,BATCH).all();
 if(rows?.success!==true||!Array.isArray(rows.results)||rows.results.length>BATCH)throw Error("retention_scan_failed");
 let jobs=0,failures=0;
 for(const row of rows.results){
  try{
   if(!uuid(row.id)||!validId(row.tenant_id)||!validId(row.actor_id)||!Number.isSafeInteger(row.expires_at)||row.expires_at>before)throw Error("retention_invalid_row");
   const key="ai-exports/"+row.tenant_id+"/"+row.id;
   if(!(row.status==="queued"&&row.object_key===null||row.status==="completed"&&row.object_key===key))throw Error("retention_invalid_key");
   const object=await bucket.head(key);
   if(object){
    if(object.customMetadata?.expiresAt!==String(row.expires_at)||!/^[a-f0-9]{64}$/.test(object.customMetadata?.sha256||""))throw Error("retention_object_mismatch");
    await bucket.delete(key);
    if(await bucket.head(key))throw Error("retention_delete_failed");
   }
   const deleted=await db.prepare("DELETE FROM ai_document_export_jobs WHERE id=? AND tenant_id=? AND actor_id=? AND expires_at=? AND expires_at<=?").bind(row.id,row.tenant_id,row.actor_id,row.expires_at,before).run();
   if(!resultOk(deleted))throw Error("retention_job_failed");
   jobs+=deleted.meta.changes;
  }catch{failures++}
 }
 const drafts=await db.prepare("DELETE FROM ai_document_drafts WHERE rowid IN (SELECT rowid FROM ai_document_drafts WHERE expires_at<=? ORDER BY expires_at,rowid LIMIT ?)").bind(now,BATCH).run();
 const quota=await db.prepare("DELETE FROM ai_document_export_quota WHERE rowid IN (SELECT rowid FROM ai_document_export_quota WHERE window_start<=? ORDER BY window_start,rowid LIMIT ?)").bind(Math.floor(now/HOUR)*HOUR-HOUR,BATCH).run();
 if(!resultOk(drafts)||!resultOk(quota)||failures)throw Error("retention_cleanup_not_verified");
 return {enabled:true,jobs,drafts:drafts.meta.changes,quota:quota.meta.changes};
}
