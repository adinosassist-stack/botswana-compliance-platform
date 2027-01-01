/** Protected provisioning of *inert* Dock resources only.
 * Run from the owner-dispatched, independently approved staging environment.
 * Fixture qualification uses a disposable synthetic session in the isolated database.
 */
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {DOCK_HOST,DOCK_WORKER,AI_WORKER,PRIVATE_DOCK_BACKEND,verifyDockIngress} from "./dock-hosted-ingress-guard.mjs";
import {ACCOUNT,DATABASE_ID,qualifyDockStagingD1Fixture} from "./run-dock-staging-fixture.mjs";
import {DATABASE as compatibleExportDatabase,LEGACY_DATABASE as legacyExportDatabase} from "./ai-export-compatible-staging-profile.mjs";
import {RELEASE_747_PINS} from "./release-747-protected-staging-integration.mjs";
export const BOOKMARK_DIAGNOSTIC_AUTH="DIAGNOSE_RELEASE_747_DOCK_RECOVERY_BOOKMARKS_READ_ONLY";
export {ACCOUNT};
export const DATABASE="bw-dock-hosted-synthetic-staging";
const REPO="adinosassist-stack/botswana-compliance-platform";
const APP_NAME="Thebe Dock Private Staging";
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{32}$/;
const need=(ok,reason)=>{if(!ok)throw Error(reason)};
const schema=readFileSync(new URL("../cloudflare/schema/dock-hosted-staging-auth-candidate.sql",import.meta.url),"utf8");
const safeEmail=/^[^@\s*]+@[^@\s*]+\.[^@\s*]+$/;
export function safeD1MessageHint(value){
 const raw=String(value||"").toUpperCase();
 const tokens=raw.match(/\b(?:SQLITE_[A-Z_]+|D1|DB|CLOUDFLARE|INTERNAL|ERROR|FAILED|NOT|AUTHORIZED|AUTHORIZATION|PERMISSION|DENIED|FOREIGN|KEY|UNIQUE|CHECK|CONSTRAINT|NULL|TABLE|COLUMN|SYNTAX|NO|SUCH|DAILY|ROW|WRITE|READ|LIMIT|MAXIMUM|ACCOUNT|STORAGE|SIZE|OVERLOADED|NETWORK|CONNECTION|LOST|TIMEOUT|RESET|BUSY|FULL|MISMATCH|CORRUPT|IOERR|CANTOPEN|NOMEM|LOCKED|REACHED)\b/g)||[];
 return tokens.slice(0,10).join(" ")||"UNCLASSIFIED_MESSAGE";
}
export function validateInputs(env){
  need(env.GITHUB_REPOSITORY===REPO&&env.GITHUB_REF==="refs/heads/main"&&env.GITHUB_ACTOR==="adinosassist-stack","owner_main_required");
  need(/^[a-f0-9]{40}$/.test(env.EXPECTED_SHA||"")&&env.GITHUB_SHA===env.EXPECTED_SHA,"exact_sha_required");
  need(["PROVISION_INERT_DOCK_STAGING","PREFLIGHT_DOCK_STAGING_ACTIVATION","QUALIFY_DOCK_STAGING_D1_WRITE","QUALIFY_DOCK_STAGING_D1_FIXTURE",BOOKMARK_DIAGNOSTIC_AUTH].includes(env.AUTHORIZATION),"explicit_scope_required");
  need(env.CLOUDFLARE_ACCOUNT_ID===ACCOUNT&&!!env.CLOUDFLARE_API_TOKEN,"dedicated_account_credentials_required");
  if(env.AUTHORIZATION==="PROVISION_INERT_DOCK_STAGING"){
    need(UUID.test(env.DOCK_STAGING_BOOTSTRAP_VERSION_ID||""),"reviewed_inert_version_required");
  }else{
    need(UUID.test(env.DOCK_ROLLBACK_WORKSPACE_VERSION||"")&&UUID.test(env.DOCK_ROLLBACK_BACKEND_VERSION||""),"exact_active_worker_versions_required");
  }
  if(env.AUTHORIZATION===BOOKMARK_DIAGNOSTIC_AUTH){
    need(env.GITHUB_TRIGGERING_ACTOR==="adinosassist-stack"&&env.GITHUB_RUN_ATTEMPT==="1","bookmark_diagnostic_owner_first_attempt_required");
    need(env.DOCK_ROLLBACK_WORKSPACE_VERSION===RELEASE_747_PINS.workspace&&env.DOCK_ROLLBACK_BACKEND_VERSION===RELEASE_747_PINS.backend,"release_747_rollback_pin_mismatch");
    need(!!env.AI_EXPORT_STAGING_D1_READ_TOKEN&&env.AI_EXPORT_STAGING_D1_READ_TOKEN!==env.CLOUDFLARE_API_TOKEN,"bookmark_diagnostic_distinct_export_read_credential_required");
  }
  const emails=(env.DOCK_STAGING_TESTER_EMAILS||"").split(",").map(s=>s.trim().toLowerCase()).filter(Boolean);
  need(emails.length>=1&&emails.length<=5&&new Set(emails).size===emails.length&&emails.every(e=>safeEmail.test(e)),"reviewed_tester_allowlist_required");
  return emails;
}
function coveringHost(value){
 const h=String(value||"").replace(/^https:\/\//,"").split("/")[0].toLowerCase();
 return h===DOCK_HOST||h.includes("*")&&DOCK_HOST.endsWith(h.split("*").pop());
}
export function verifyInertSettings(settings){
 const bs=settings?.bindings;
 need(Array.isArray(bs)&&new Set(bs.map(b=>b.name)).size===bs.length,"inert_binding_inventory_invalid");
 const expected={APP_ENV:"staging",DOCK_STAGING_RESEARCH_ENABLED:"false",THEBE_GENERAL_AI_ENABLED:"false",THEBE_GENERAL_AI_RESEARCH_ENABLED:"false",AI_FEATURES_DEFAULT:"off",THEBE_INTERNAL_AUTONOMY_ENABLED:"false",AGENT_BOUNDED_TASK_EXECUTION_ENABLED:"0",THEBE_LIVE_VOICE_ENABLED:"false",THEBE_MARKETING_VOICE_ENABLED:"false",PAYMENT_PROVIDER:"none",REGISTRATION_MODE:"hold"};
 need(bs.every(b=>b.type==="assets"&&b.name==="ASSETS"||b.type==="plain_text"&&Object.hasOwn(expected,b.name)&&b.text===expected[b.name]),"unexpected_inert_binding");
 for(const [name,value] of Object.entries(expected))need(bs.some(b=>b.name===name&&b.type==="plain_text"&&b.text===value),"inert_variable_missing");
 return true;
}
export function verifyCurrentDeployment(deployments,expectedVersion){
 const versions=deployments?.deployments?.[0]?.versions;
 need(UUID.test(expectedVersion||"")&&Array.isArray(versions)&&versions.length===1&&versions[0].version_id===expectedVersion&&versions[0].percentage===100,"inert_deployment_identity_mismatch");
 return true;
}
export function verifyInitialInventory({apps,domains,routes,dns,databases,workspaceSubdomain,backendSubdomain,settings}){
 for(const a of [apps,domains,routes,dns,databases])need(Array.isArray(a),"incomplete_inventory");
 verifyInertSettings(settings);
 for(const s of [workspaceSubdomain,backendSubdomain])need(s?.enabled===false&&s?.previews_enabled===false,"direct_ingress_present");
 need(!apps.some(a=>a.name===APP_NAME||coveringHost(a.domain)||(a.self_hosted_domains||[]).some(coveringHost)||(a.destinations||[]).some(d=>coveringHost(d.uri)||["all_workers","all_preview_workers"].includes(d.type))),"access_collision");
 need(!domains.some(d=>d.hostname===DOCK_HOST||d.hostname==="ai-staging.thebedesk.com"||[DOCK_WORKER,AI_WORKER].includes(d.service)),"custom_domain_collision");
 need(!routes.some(r=>coveringHost(r.pattern)||[DOCK_WORKER,AI_WORKER].includes(r.script)),"worker_route_collision");
 need(!dns.some(d=>coveringHost(d.name)),"dns_collision");
 need(!databases.some(d=>d.name===DATABASE),"database_already_exists");
 return true;
}
// Fixed categories only: never echo raw API paths, IDs, query strings or messages.
function dockReadEndpointCategory(path){
 const p=String(path).split("?")[0], a="/accounts/"+ACCOUNT;
 if(p==="/zones")return "zone_inventory";
 if(p===a+"/access/apps")return "account_access_apps";
 if(new RegExp("^"+a+"/access/apps/[a-f0-9-]{36}/policies$").test(p))return "access_app_policies";
 if(p===a+"/workers/domains")return "worker_domains";
 if(p===a+"/d1/database")return "d1_inventory";
 if(p===a+"/d1/database/"+DATABASE_ID+"/time_travel/bookmark")return "dock_auth_recovery_bookmark";
 if(p===a+"/d1/database/"+compatibleExportDatabase+"/time_travel/bookmark")return "compatible_export_recovery_bookmark";
 if(p===a+"/d1/database/"+legacyExportDatabase+"/time_travel/bookmark")return "legacy_export_recovery_bookmark";
 if(/^\/zones\/[a-f0-9]{32}\/access\/apps$/.test(p))return "zone_access_apps";
 if(/^\/zones\/[a-f0-9]{32}\/workers\/routes$/.test(p))return "zone_worker_routes";
 if(/^\/zones\/[a-f0-9]{32}\/dns_records$/.test(p))return "zone_dns_records";
 for(const [role,name] of [["workspace",DOCK_WORKER],["backend",PRIVATE_DOCK_BACKEND],["ai",AI_WORKER]]){
   for(const field of ["settings","subdomain","deployments"]){
     if(p===a+"/workers/scripts/"+name+"/"+field)return role+"_"+field;
   }
 }
 return "unclassified_get";
}
export function client(token,fetchImpl=fetch){
 return async(method,path,body)=>{
   const response=await fetchImpl("https://api.cloudflare.com/client/v4"+path,{method,headers:{Authorization:"Bearer "+token,...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify(body):undefined,redirect:"error",signal:AbortSignal.timeout(30000)});
   const data=await response.json().catch(()=>null);
   // Cloudflare responses can contain request data. Derive only fixed labels and error codes.
   if(!response.ok||data?.success!==true){
     const error=Error("cloudflare_request_failed_"+method+"_"+response.status);
     if(method==="GET"){
       const codes=(Array.isArray(data?.errors)?data.errors.slice(0,5):[]).map(item=>item?.code).filter(code=>Number.isInteger(code)&&code>0&&code<=9999999);
       error.dockReadFailure={endpointCategory:dockReadEndpointCategory(path),status:response.status,codes};
       console.error(JSON.stringify({phase:"dock_read_request_failed",...error.dockReadFailure}));
     }
     if(method==="POST"&&path==="/accounts/"+ACCOUNT+"/d1/database/"+DATABASE_ID+"/query"){
       const entries=Array.isArray(data?.errors)?data.errors.slice(0,5):[];
       const codes=entries.map(item=>item?.code).filter(code=>Number.isInteger(code)&&code>0&&code<=9999999);
       const messages=entries.map(item=>typeof item?.message==="string"?item.message:"").join(" ");
       const reason=response.status===401||response.status===403||codes.includes(10000)||
         /not authorized|permission denied|read.only|authentication error|SQLITE_AUTH/i.test(messages)?"authorization":
         /daily row write limit/i.test(messages)?"daily_write_limit":
         /daily row read limit/i.test(messages)?"daily_read_limit":
         /maximum (?:account storage|DB size)|storage limit|SQLITE_FULL/i.test(messages)?"storage_limit":
         /overloaded|SQLITE_BUSY|SQLITE_LOCKED/i.test(messages)||codes.includes(7429)?"overloaded":
         /constraint|FOREIGN KEY|UNIQUE constraint/i.test(messages)?"constraint":
         /no such (table|column)|syntax error|incomplete input/i.test(messages)?"sql":
         /invalid|missing required/i.test(messages)?"request":
         response.status>=500?"upstream_failure":"unclassified";
       // Preserve a bounded redacted hint and one-way fingerprint for diagnosis.
       // Never log raw SQL, response text, parameters, identity, headers or credentials.
       const messageHint=safeD1MessageHint(messages);
       const messageFingerprint=messages?createHash("sha256").update(messages).digest("hex").slice(0,16):undefined;
       const ray=response.headers?.get("cf-ray")??"";
       const rayId=/^[a-f0-9]{16,32}-[A-Z]{3}$/.test(ray)?ray:undefined;
       error.dockD1Failure={status:response.status,reason,codes,messageHint,...(messageFingerprint?{messageFingerprint}:{}),...(rayId?{rayId}:{})};
       console.error(JSON.stringify({phase:"dock_d1_request_failed",...error.dockD1Failure}));
     }
     throw error;
   }
   return data;
 };
}
async function list(api,path){
 let all=[];
 for(let page=1;page<=100;page++){
   const r=await api("GET",path+(path.includes("?")?"&":"?")+"per_page=100&page="+page);
   need(Array.isArray(r.result),"list_unavailable");
   all.push(...r.result);
   const n=r.result_info;
   if(!n){need(r.result.length<100,"pagination_unqualified");return all;}
   if(Number.isInteger(n.total_pages)&&page>=n.total_pages){if(Number.isInteger(n.total_count))need(all.length===n.total_count,"inventory_count_mismatch");return all;}
   if(Number.isInteger(n.total_count)&&all.length===n.total_count)return all;
   if(r.result.length<100&&!Number.isInteger(n.total_pages)&&!Number.isInteger(n.total_count))return all;
   need(r.result.length>0,"pagination_incomplete");
 }
 throw Error("inventory_limit_exceeded");
}
const result=async(api,path)=>(await api("GET",path)).result;
async function inventory(api,zone){
 const account="/accounts/"+ACCOUNT;
 const a=await list(api,account+"/access/apps");
 const z=await list(api,"/zones/"+zone+"/access/apps");
 const apps=[...a,...z.filter(x=>!a.some(y=>y.id===x.id))];
 return {apps,domains:await list(api,account+"/workers/domains"),routes:await result(api,"/zones/"+zone+"/workers/routes"),dns:await list(api,"/zones/"+zone+"/dns_records"),databases:await list(api,account+"/d1/database"),
 workspaceSubdomain:await result(api,account+"/workers/scripts/"+DOCK_WORKER+"/subdomain"),
 backendSubdomain:await result(api,account+"/workers/scripts/"+AI_WORKER+"/subdomain"),
 settings:await result(api,account+"/workers/scripts/"+DOCK_WORKER+"/settings")};
}
export async function provisionInertResources({api,emails,assertMain,expectedVersion}){
 const account="/accounts/"+ACCOUNT;
 const zones=await list(api,"/zones?name=thebedesk.com&account.id="+ACCOUNT);
 need(zones.length===1&&zones[0].name==="thebedesk.com"&&zones[0].account?.id===ACCOUNT&&hex.test(zones[0].id||"")&&zones[0].status==="active","zone_identity_mismatch");
 const zone=zones[0].id;
 const verifyVersion=async()=>verifyCurrentDeployment(await result(api,account+"/workers/scripts/"+DOCK_WORKER+"/deployments"),expectedVersion);
 await verifyVersion();
 verifyInitialInventory(await inventory(api,zone));
 await assertMain();
 const created=(await api("POST",account+"/d1/database",{name:DATABASE})).result;
 need(created?.name===DATABASE&&UUID.test(created.uuid||"")&&![ "8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce","ff229eef-7724-49ae-9d68-d3a1db669b63"].includes(created.uuid),"new_database_identity_unconfirmed");
 const database=created.uuid,path=account+"/d1/database/"+database;
 const details=await result(api,path);
 need(details?.name===DATABASE&&details.uuid===database,"database_readback_mismatch");
 const empty=(await api("POST",path+"/query",{sql:"SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name <> '_cf_KV'"})).result;
 need(empty?.length===1&&empty[0].success===true&&empty[0].results?.length===0,"new_database_not_empty");
 await assertMain();
 const statements=schema.replace(/^\s*--[^\n]*$/gm,"").split(";").map(sql=>sql.trim()).filter(Boolean).filter(sql=>sql!=="PRAGMA foreign_keys=ON");
 // The schema is checked in and offline-qualified. Never accept arbitrary SQL.
 // Strip checked-in line comments and omit PRAGMA; D1 enforces foreign keys.
 const q=(await api("POST",path+"/query",{batch:statements.map(sql=>({sql})).concat([{sql:"INSERT INTO dock_staging_identity(id,database_id,environment) VALUES(1,?,'dock-hosted-staging')",params:[database]}])})).result;
 need(Array.isArray(q)&&q.length===statements.length+1&&q.every(x=>x.success===true),"schema_apply_unconfirmed");
 const check=(await api("POST",path+"/query",{batch:[{sql:"SELECT database_id,environment FROM dock_staging_identity WHERE id=1"},{sql:"SELECT (SELECT COUNT(*) FROM users) AS users,(SELECT COUNT(*) FROM tenants) AS tenants,(SELECT COUNT(*) FROM sessions) AS sessions"},{sql:"PRAGMA foreign_key_check"}]})).result;
 need(check?.length===3&&check.every(x=>x.success===true)&&check[0].results?.[0]?.database_id===database&&check[0].results[0].environment==="dock-hosted-staging"&&["users","tenants","sessions"].every(k=>check[1].results?.[0]?.[k]===0)&&check[2].results?.length===0,"database_schema_readback_failed");
 await assertMain();
 const app=(await api("POST",account+"/access/apps",{name:APP_NAME,type:"self_hosted",domain:DOCK_HOST,destinations:[{type:"public",uri:DOCK_HOST}],session_duration:"15m",app_launcher_visible:false,options_preflight_bypass:false})).result;
 need(UUID.test(app?.id||"")&&app.domain===DOCK_HOST,"access_app_creation_unconfirmed");
 const appPath=account+"/access/apps/"+app.id;
 await api("POST",appPath+"/policies",{name:"Explicit Dock staging testers",decision:"allow",precedence:1,include:emails.map(email=>({email:{email}})),exclude:[],require:[],session_duration:"15m"});
 const before=await inventory(api,zone);
 verifyInertSettings(before.settings);
 const policies=await list(api,appPath+"/policies");
 verifyDockIngress({...before,policies,appId:app.id,testerEmails:emails,inventoryComplete:true,phase:"before-attach"});
 need(!before.dns.some(d=>coveringHost(d.name)),"dns_drift_before_attach");
 await verifyVersion();
 await assertMain();
 // The Worker is still inert: no origin, DB, session, service or provider binding.
 const domain=(await api("PUT",account+"/workers/domains",{hostname:DOCK_HOST,service:DOCK_WORKER,zone_id:zone,enabled:true,previews_enabled:false})).result;
 need(domain?.hostname===DOCK_HOST&&domain.service===DOCK_WORKER&&typeof domain.id==="string","domain_attachment_unconfirmed");
 const after=await inventory(api,zone);
 await verifyVersion();
 verifyInertSettings(after.settings);
 verifyDockIngress({...after,policies:await list(api,appPath+"/policies"),appId:app.id,testerEmails:emails,inventoryComplete:true,phase:"after-attach"});
 return {ok:true,databaseId:database,accessAppId:app.id,domainId:domain.id,hostname:DOCK_HOST,inert:true,productionUntouched:true};
}
export async function verifyActivationReadiness({api, emails, expectedVersion, serviceTokenId, expectedBackendVersion, includeAccessAudience=false}){
 const account="/accounts/"+ACCOUNT;
 const zones=await list(api,"/zones?name=thebedesk.com&account.id="+ACCOUNT);
 need(zones.length===1&&zones[0].name==="thebedesk.com"&&zones[0].account?.id===ACCOUNT&&hex.test(zones[0].id||"")&&zones[0].status==="active","zone_identity_mismatch");
 const current=await inventory(api,zones[0].id);
 const inert=expectedBackendVersion===undefined;
 if(inert)verifyInertSettings(current.settings);
 verifyCurrentDeployment(await result(api,account+"/workers/scripts/"+DOCK_WORKER+"/deployments"),expectedVersion);
 const apps=current.apps.filter(app=>app.name===APP_NAME);
 need(apps.length===1&&UUID.test(apps[0].id||""),"staging_access_app_identity_mismatch");
 const appId=apps[0].id;
 const policies=await list(api,account+"/access/apps/"+appId+"/policies");
 verifyDockIngress({...current,policies,appId,testerEmails:emails,serviceTokenId,inventoryComplete:true,phase:"after-attach"});
 const databases=current.databases.filter(database=>database.name===DATABASE);
 need(databases.length===1&&databases[0].uuid===DATABASE_ID,"staging_database_identity_mismatch");
 const backendSubdomain=await result(api,account+"/workers/scripts/"+PRIVATE_DOCK_BACKEND+"/subdomain");
 need(backendSubdomain?.enabled===false&&backendSubdomain?.previews_enabled===false,"private_backend_direct_ingress_present");
 const backendPath=account+"/workers/scripts/"+PRIVATE_DOCK_BACKEND;
 const backendDeployments=await result(api,backendPath+"/deployments");
 const backendVersion=expectedBackendVersion??backendDeployments?.deployments?.[0]?.versions?.[0]?.version_id;
 verifyCurrentDeployment(backendDeployments,backendVersion);
 if(inert){
  const settings=await result(api,backendPath+"/settings");
  const bindings=settings?.bindings;
  need(Array.isArray(bindings)&&new Set(bindings.map(binding=>binding.name)).size===bindings.length,"backend_binding_inventory_invalid");
  const resources=bindings.filter(binding=>binding.type!=="plain_text");
  need(resources.length===1&&resources[0].type==="d1"&&resources[0].name==="DB"&&resources[0].id===DATABASE_ID,"backend_database_binding_mismatch");
  for(const name of ["THEBE_GENERAL_AI_ENABLED","THEBE_GENERAL_AI_RESEARCH_ENABLED","THEBE_LIVE_VOICE_ENABLED"]){
    need(bindings.some(binding=>binding.name===name&&binding.type==="plain_text"&&binding.text==="false"),"backend_feature_not_disabled");
  }
 }
 // Confirm neither Worker changed while the inventory and bindings were checked.
 verifyCurrentDeployment(await result(api,backendPath+"/deployments"),backendVersion);
 verifyCurrentDeployment(await result(api,account+"/workers/scripts/"+DOCK_WORKER+"/deployments"),expectedVersion);
 return {ok:true,hostname:DOCK_HOST,databaseId:DATABASE_ID,inert,
   ...(includeAccessAudience?{accessAudience:apps[0].aud}:{}),
   rollbackVersions:{workspace:expectedVersion,backend:backendVersion}};
}
// Qualify statement and batch transport with an UPDATE that cannot match a row.
export async function qualifyDockStagingD1Write({api,databaseId,assertMain}){
 need(databaseId===DATABASE_ID,"dedicated_dock_database_required");
 const endpoint="/accounts/"+ACCOUNT+"/d1/database/"+DATABASE_ID+"/query";
 const marker=(await api("POST",endpoint,{sql:"SELECT database_id,environment FROM dock_staging_identity WHERE id=1"})).result?.[0]?.results;
 need(marker?.length===1&&marker[0].database_id===DATABASE_ID&&marker[0].environment==="dock-hosted-staging","dock_staging_identity_mismatch");
 const probe={sql:"UPDATE tenants SET name=name WHERE id=? AND 0",params:["dock-fixture-no-op"]};
 async function qualify(label,body,count){
   await assertMain();
   let response;
   try{response=await api("POST",endpoint,body)}
   catch(error){
     const d=error?.dockD1Failure;
     throw Error("dock_d1_"+label+"_write_failed"+(d?"_HTTP_"+d.status+"_"+d.reason+"_codes_"+d.codes.join("_"):""));
   }
   const results=response.result;
   need(Array.isArray(results)&&results.length===count&&results.every(r=>r?.success===true&&r.meta?.changes===0),
     "dock_d1_"+label+"_zero_changes_unverified");
   console.log(JSON.stringify({phase:"dock_d1_"+label+"_write_verified",changes:0}));
 }
 await qualify("single",probe,1);
 await qualify("batch",{batch:[probe,probe]},2);
 return {singleWrite:"verified",batchWrite:"verified",rowsChanged:0};
}

// Only fixed, read-only GETs. Neither bookmark value nor raw error is emitted.
export async function verifyRelease747RecoveryBookmarks({api,readApi,report=value=>console.log(JSON.stringify(value))}){
 const root="/accounts/"+ACCOUNT+"/d1/database/";
 const checks=[["dock_auth",api,DATABASE_ID],["compatible_export",readApi,compatibleExportDatabase]];
 const results={};
 for(const [role,credential,databaseId] of checks){
  let outcome="request_failed";
  try{
   const value=(await credential("GET",root+databaseId+"/time_travel/bookmark")).result?.bookmark;
   outcome=typeof value==="string"&&value.trim().length>0?"verified":"bookmark_missing";
  }catch{/* client emits only fixed category, status and numeric codes */}
  results[role]=outcome;
  report({phase:"release_747_recovery_bookmark_diagnostic",role,outcome});
 }
 need(Object.values(results).every(value=>value==="verified"),"release_747_recovery_bookmarks_unverified");
 return results;
}

async function main(){
 const env=process.env,emails=validateInputs(env);
 need(!!env.GH_TOKEN,"github_read_token_required");
 const assertMain=async()=>{
   const response=await fetch("https://api.github.com/repos/"+REPO+"/git/ref/heads/main",{headers:{Authorization:"Bearer "+env.GH_TOKEN,Accept:"application/vnd.github+json"},redirect:"error",signal:AbortSignal.timeout(15000)});
   need(response.ok&&(await response.json()).object?.sha===env.EXPECTED_SHA,"protected_main_drift");
 };
 const options={api:client(env.CLOUDFLARE_API_TOKEN),emails,assertMain,expectedVersion:env.DOCK_STAGING_BOOTSTRAP_VERSION_ID};
 let report;
 if(env.AUTHORIZATION!=="PROVISION_INERT_DOCK_STAGING"){
   const workspaceVersion=env.DOCK_ROLLBACK_WORKSPACE_VERSION;
   const backendVersion=env.DOCK_ROLLBACK_BACKEND_VERSION;
   need(UUID.test(workspaceVersion||"")&&UUID.test(backendVersion||""),"exact_active_worker_versions_required");
   await assertMain();
   report=await verifyActivationReadiness({...options,expectedVersion:workspaceVersion,expectedBackendVersion:backendVersion,serviceTokenId:env.DOCK_RESEARCH_SERVICE_TOKEN_ID||undefined});
   if(env.AUTHORIZATION===BOOKMARK_DIAGNOSTIC_AUTH){
     report.recoveryBookmarks=await verifyRelease747RecoveryBookmarks({api:options.api,readApi:client(env.AI_EXPORT_STAGING_D1_READ_TOKEN)});
   }else if(env.AUTHORIZATION==="QUALIFY_DOCK_STAGING_D1_WRITE"){
     report.d1WriteQualification=await qualifyDockStagingD1Write({api:options.api,databaseId:report.databaseId,assertMain});
   }else if(env.AUTHORIZATION==="QUALIFY_DOCK_STAGING_D1_FIXTURE"){
     report.d1FixtureQualification=await qualifyDockStagingD1Fixture({api:options.api,verifiedDatabaseId:report.databaseId,assertMain});
   }
   await assertMain();
 }else{
   report=await provisionInertResources(options);
 }
 console.log(JSON.stringify(report));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{await main()}catch(e){console.error("Dock inert provisioning stopped:",String(e.message||"unknown").replace(/[^a-zA-Z0-9_ -]/g,"").slice(0,120));process.exitCode=1}
}
