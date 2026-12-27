// Review-only resource/identity contract. Never a Wrangler configuration.
// It names the exact newly provisioned staging resources, not a live profile.
import {createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
export const ACCOUNT="ddd23cab31928a4bb3d4998df9b26d1d";
export const DATABASE="f962cc50-9cdb-4a20-a6ad-1b378c39f6ad";
export const BUCKET="bw-ai-exports-production-compatible-staging";
export const LEGACY_DATABASE="ee6ddc6b-9de7-43f5-97e8-39442f1d1135";
export const CORE_DATABASE="8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce";
export const AUTH_DATABASE="c63255cf-c589-4f6b-99c7-2d2e437566b5";
export const SCHEMA_SHA256="b6c81a56bea6fee2d454f08d6f97418e67d14350069b91dbfab5b9e3e914d398";
export const SCHEMA_PATH=new URL("../docs/ai-export-production-schema-candidate.sql",import.meta.url);
// D1 exposes reserved _cf_KV in sqlite_master even on an empty database.
// Exclude only these exact provider table names, not other _cf_* objects.
export const SCHEMA_QUERY="SELECT type,name,tbl_name,sql FROM sqlite_master WHERE substr(name,1,7)<>'sqlite_' AND NOT (type='table' AND name IN ('_cf_METADATA','_cf_KV')) ORDER BY type,name";
export const TABLES=Object.freeze(["ai_document_drafts","ai_document_export_jobs","ai_document_export_quota","ai_document_erasure_fences"]);
export const BASELINES=Object.freeze({
 // Release 738 promotion, run 52018615676.
 "bw-compliance-os":"1716908e-6426-450f-8adf-9117a5d932cd",
 "bw-dock-private-ai-staging":"ddb3ecaa-6eeb-408c-8a6d-2f3d0fa36a9c",
 "bw-dock-research-workspace-staging":"505956c3-5bb1-4094-9031-b8f716774601",
});
export const profile=Object.freeze({
 reviewOnly:true, runtimeMounted:false, productionReady:false, authorizedToDeploy:false,
 APP_ENV:"staging", publicRoutes:false, workersDev:false, previewUrls:false,
 workspaceOrigin:"https://dock-staging.thebedesk.com",
 backendOrigin:"https://ai-staging.thebedesk.com",
 workspace:Object.freeze({worker:"bw-dock-research-workspace-staging",DB:AUTH_DATABASE,STAGING_AI:"bw-dock-private-ai-staging"}),
 backend:Object.freeze({worker:"bw-dock-private-ai-staging",DB:AUTH_DATABASE,AI_EXPORT_DB:DATABASE,EXPORTS:BUCKET}),
 flags:Object.freeze({
  THEBE_GENERAL_AI_ENABLED:"false",THEBE_GENERAL_AI_DOCUMENTS_ENABLED:"false",THEBE_GENERAL_AI_RESEARCH_ENABLED:"false",
  THEBE_AI_EXPORTS_ENABLED:"false",THEBE_AI_PRODUCTION_PDF_ENABLED:"false",THEBE_AI_PRODUCTION_RETENTION_ENABLED:"false",
  THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED:"false",THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED:"false",
  THEBE_LIVE_VOICE_ENABLED:"false",DOCK_STAGING_RESEARCH_ENABLED:"false",DOCK_STAGING_ADMISSION_ENABLED:"false",
 }),
});
const digest=value=>createHash("sha256").update(value,"utf8").digest("hex");
export const schemaFingerprint=rows=>{
 if(!Array.isArray(rows)||rows.some(r=>!r||!["table","index","trigger","view"].includes(r.type)||
     typeof r.name!=="string"||typeof r.tbl_name!=="string"||typeof r.sql!=="string"))throw Error("invalid_schema_inventory");
 return digest(JSON.stringify(rows.map(({type,name,tbl_name,sql})=>[type,name,tbl_name,sql])));
};
export function qualifyCompatibleSchema({accountId=ACCOUNT,databaseId=DATABASE,bucket=BUCKET,appEnv="staging",ddl=readFileSync(SCHEMA_PATH,"utf8"),expectedSha256=SCHEMA_SHA256}={}){
 if(accountId!==ACCOUNT||databaseId!==DATABASE||bucket!==BUCKET||appEnv!=="staging")throw Error("compatible_target_mismatch");
 if(expectedSha256!==SCHEMA_SHA256||typeof ddl!=="string"||digest(ddl)!==SCHEMA_SHA256)throw Error("compatible_schema_digest_mismatch");
 const db=new DatabaseSync(":memory:");
 try{
  // The reviewed SQL is immutable; SQLite parses whole statements including
  // BEGIN/END triggers, rather than splitting on embedded semicolons.
  db.exec(ddl);
  const rows=db.prepare(SCHEMA_QUERY).all();
  if(rows.length!==14||rows.filter(x=>x.type==="table").length!==4||
     rows.filter(x=>x.type==="trigger").length!==6||
     rows.filter(x=>x.type==="index").length!==4||
     TABLES.some(name=>!rows.some(x=>x.type==="table"&&x.name===name)))throw Error("unexpected_candidate_schema");
  const fingerprint=schemaFingerprint(rows);
  db.exec(ddl);
  if(schemaFingerprint(db.prepare(SCHEMA_QUERY).all())!==fingerprint)throw Error("schema_not_idempotent");
  return {schemaSha256:SCHEMA_SHA256,fingerprint,objects:rows.length,approvedToApply:false,productionReady:false};
 }finally{db.close()}
}
