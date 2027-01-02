import {resolve} from "node:path";

export const RELEASE_747_DOCUMENT_AUTH="REHEARSE_RELEASE_747_PRIVATE_HOSTED_DOCUMENT_BROWSER_STAGING_ONLY";
export const RELEASE_747_CANDIDATE="f521ac3d2707c34e490317c29a4de84957d17c29";
export const RELEASE_747_PINS=Object.freeze({workspace:"505956c3-5bb1-4094-9031-b8f716774601",backend:"ddb3ecaa-6eeb-408c-8a6d-2f3d0fa36a9c"});
const database="c63255cf-c589-4f6b-99c7-2d2e437566b5",exportsDb="f962cc50-9cdb-4a20-a6ad-1b378c39f6ad",bucket="bw-ai-exports-production-compatible-staging";
const workers={workspace:"bw-dock-research-workspace-staging",backend:"bw-dock-private-ai-staging"};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const require=(v,msg)=>{if(!v)throw Error(msg);};
const storageFor=role=>role==="workspace"?[["DB",database]]:[["AI_BUDGET_DB",database],["AI_EXPORT_DB",exportsDb],["DB",database]];
export function bindRelease747Profile(profile,role,root,team,audience){
 require(Object.hasOwn(workers,role)&&profile.name===workers[role]&&profile.workers_dev===false&&profile.preview_urls===false&&
  profile.keep_vars===false&&profile.vars.APP_ENV==="staging"&&profile.vars.DOCK_STAGING_PROVIDER==="openai-document"&&
  profile.vars.THEBE_GENERAL_AI_RESEARCH_ENABLED==="false"&&profile.vars.THEBE_LIVE_VOICE_ENABLED==="false"&&
  profile.vars.THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED==="true"&&profile.vars.THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED==="true"&&
  !profile.routes&&!profile.route&&!profile.vars.AI_EXPORT_PRODUCTION_DATABASE_ID&&!profile.vars.AI_EXPORT_PRODUCTION_BUCKET,"release_747_profile_mismatch");
 require(/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(team)&&/^[a-f0-9]{64}$/.test(audience),"release_747_access_mismatch");
 require(same(profile.d1_databases.map(b=>[b.binding,b.database_id]).sort(),storageFor(role)),"release_747_database_mismatch");
 if(role==="workspace"){
  require(profile.vars.PUBLIC_ORIGIN==="https://dock-staging.thebedesk.com"&&profile.vars.DOCK_STAGING_ADMISSION_ENABLED==="true"&&
    profile.vars.DOCK_STAGING_ACCESS_TEAM_ORIGIN===team&&profile.vars.DOCK_STAGING_ACCESS_AUD===audience&&
    same(profile.services,[{binding:"STAGING_AI",service:workers.backend}])&&!profile.r2_buckets&&
    profile.assets?.binding==="ASSETS"&&profile.assets.run_worker_first===true,"release_747_workspace_profile_mismatch");
  profile.assets.directory=resolve(root,"release-747-staging-public");
 }else{
  require(profile.vars.PUBLIC_ORIGIN==="https://ai-staging.thebedesk.com"&&profile.vars.THEBE_AI_COMPATIBLE_STAGING_PDF_ENABLED==="true"&&
   profile.vars.THEBE_AI_BUDGET_ENFORCEMENT_ENABLED==="true"&&profile.vars.THEBE_AI_BUDGET_RESERVATION_MICRO_USD==="100000"&&
   same(profile.r2_buckets,[{binding:"EXPORTS",bucket_name:bucket}])&&!profile.services&&!profile.assets,"release_747_backend_profile_mismatch");
  profile.main=resolve(root,"cloudflare/src/release-747-protected-staging-backend.js");
  Object.assign(profile.vars,{AI_EXPORT_STAGING_DATABASE_ID:exportsDb,AI_EXPORT_STAGING_BUCKET:bucket,
    DOCK_STAGING_WORKSPACE_ORIGIN:"https://dock-staging.thebedesk.com",
    DOCK_STAGING_ADMISSION_ENABLED:"true",DOCK_STAGING_ACCESS_TEAM_ORIGIN:team,DOCK_STAGING_ACCESS_AUD:audience});
 }
 return profile;
}
export function verifyRelease747Version(role,version,id){
 require(Object.hasOwn(workers,role)&&version?.id===id&&Array.isArray(version.resources?.bindings),"release_747_version_readback");
 const entries=version.resources.bindings;
 require(same(entries.filter(b=>b.type==="d1").map(b=>[b.name,b.id]).sort(),storageFor(role)),"release_747_uploaded_database_mismatch");
 require(same(entries.filter(b=>b.type==="r2_bucket").map(b=>[b.name,b.bucket_name]).sort(),
  role==="workspace"?[]:[["EXPORTS",bucket]]),"release_747_uploaded_bucket_mismatch");
 require(same(entries.filter(b=>b.type==="service").map(b=>[b.name,b.service]).sort(),
  role==="workspace"?[["STAGING_AI",workers.backend]]:[]),"release_747_uploaded_service_mismatch");
 require(!entries.some(b=>["EVIDENCE","AI_EXPORT_PRODUCTION_DATABASE_ID","AI_EXPORT_PRODUCTION_BUCKET"].includes(b.name)),"release_747_uploaded_production_binding");
}
