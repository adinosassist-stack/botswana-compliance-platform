/** Protected hosted document browser lifecycle. Live activation is exclusively
 * supplied by the existing owner-dispatched, independently approved runner.
 */
import {createHash,createHmac,randomBytes,randomUUID} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
import {ACCOUNT,verifyActivationReadiness} from "./dock-provision-inert-resources.mjs";
import {PRIVATE_DOCK_BACKEND} from "./dock-hosted-ingress-guard.mjs";
import {createDockStagingD1,DATABASE_ID} from "./run-dock-staging-fixture.mjs";
import {DATABASE as compatibleDatabase,BUCKET as compatibleBucket,SCHEMA_QUERY,schemaFingerprint,qualifyCompatibleSchema} from "./ai-export-compatible-staging-profile.mjs";
import {readDockActivationFailure} from "./dock-hosted-document-activation.mjs";
const database="ee6ddc6b-9de7-43f5-97e8-39442f1d1135",bucketName="bw-ai-exports-staging";
const origin="https://dock-staging.thebedesk.com";
const root="/accounts/"+ACCOUNT;
const need=(ok,reason)=>{if(!ok)throw Error(reason)};
const scopePattern=/^dock-fixture-[a-f0-9]{32}-tenant$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
// Slots use the sorted, normalized allowlist: the verified Access policy is never narrowed or changed.
export function selectDocumentWindowTester(emails,slot){
 need(Array.isArray(emails)&&emails.length>=1&&emails.length<=5&&new Set(emails).size===emails.length&&emails.every(e=>typeof e==="string"&&e===e.trim().toLowerCase()&&/^[^@\s*]+@[^@\s*]+\.[^@\s*]+$/.test(e)),"document_window_tester_allowlist_invalid");
 need(typeof slot==="string"&&/^[1-5]$/.test(slot)&&Number(slot)<=emails.length,"document_window_tester_slot_invalid");
 return [...emails].sort()[Number(slot)-1];
}
// Release 747 uses existing D1 REST and bucket-scoped R2 S3 credentials, not a
// Wrangler remote preview session. Only these exact synthetic cleanup operations
// are available to the adapter; no generic write/query or storage destination.
async function createRelease747S3(credentials){
 const {S3Client,ListObjectsV2Command,DeleteObjectCommand}=await import("@aws-sdk/client-s3");
 const s3=new S3Client({region:"auto",endpoint:"https://"+ACCOUNT+".r2.cloudflarestorage.com",
  forcePathStyle:true,credentials,maxAttempts:1});
 return {
  list:input=>s3.send(new ListObjectsV2Command(input),{abortSignal:AbortSignal.timeout(15000)}),
  delete:input=>s3.send(new DeleteObjectCommand(input),{abortSignal:AbortSignal.timeout(15000)}),
  dispose:()=>s3.destroy()
 };
}
export async function createRelease747DirectStorage({writeApi,token,tenant,actor,makeS3=createRelease747S3}){
 need(scopePattern.test(tenant)&&actor===tenant.replace(/-tenant$/,"-user"),"export_cleanup_scope");
 need(typeof token==="string"&&token.length>0,"export_direct_token_required");
 const verified=await writeApi("GET",root+"/tokens/verify");
 const tokenId=verified.result?.id;
 need(verified.result?.status==="active"&&typeof tokenId==="string"&&/^[a-f0-9]{32}$/.test(tokenId),"export_direct_token_unverified");
 // Cloudflare documents token ID + SHA-256(token value) as the S3 credentials.
 const s3=await makeS3({accessKeyId:tokenId,secretAccessKey:createHash("sha256").update(token).digest("hex")});
 const databasePath=root+"/d1/database/"+compatibleDatabase+"/query",prefix="ai-exports/"+tenant+"/";
 const tables=["ai_document_export_jobs","ai_document_export_quota","ai_document_drafts"];
 const queries=new Set(tables.map(table=>"DELETE FROM "+table+" WHERE tenant_id=? AND actor_id=?"));
 const db={prepare(sql){
  need(queries.has(sql),"export_direct_sql_scope");
  return {bind(...params){
   need(params.length===2&&params[0]===tenant&&params[1]===actor,"export_cleanup_scope");
   return {async run(){
    const result=(await writeApi("POST",databasePath,{sql,params})).result;
    need(Array.isArray(result)&&result.length===1&&result[0]?.success===true&&
     Number.isSafeInteger(result[0].meta?.changes)&&result[0].meta.changes>=0,"export_direct_delete_unverified");
    return result[0];
   }};
  }};
 }};
 const bucket={
  async list({limit,prefix:requested}){
   need(limit===100&&(requested===undefined||requested===prefix),"export_direct_list_scope");
   const result=await s3.list({Bucket:compatibleBucket,MaxKeys:100,...(requested?{Prefix:requested}:{})});
   const rows=result.Contents??[];
   need(result.IsTruncated===false&&!result.NextContinuationToken&&Array.isArray(rows)&&
    Number.isSafeInteger(result.KeyCount)&&result.KeyCount===rows.length&&rows.length<100&&
    rows.every(row=>typeof row.Key==="string"),"export_object_inventory_unverified");
   return {objects:rows.map(row=>({key:row.Key})),truncated:false};
  },
  async delete(key){
   need(typeof key==="string"&&key.startsWith(prefix)&&uuid.test(key.slice(prefix.length)),"export_object_scope_conflict");
   const result=await s3.delete({Bucket:compatibleBucket,Key:key});
   need(result?.$metadata?.httpStatusCode===204,"export_direct_object_delete_unverified");
  }
 };
 return {env:{AI_EXPORT_DB:db,EXPORTS:bucket},dispose:()=>s3.dispose(),
  // Called only after full independent empty-storage verification and exact main
  // assertion. These no-op deletions prove the existing cleanup permissions
  // before activation; neither can target real data or create a resource.
  async qualifyWrites(){
   for(const table of tables){
    const result=await db.prepare("DELETE FROM "+table+" WHERE tenant_id=? AND actor_id=?").bind(tenant,actor).run();
    need(result.meta.changes===0,"export_direct_nonempty_qualification");
   }
   await bucket.delete(prefix+randomUUID());
  }
 };
}
export function createDocumentWindowStorage({readApi,storageApi,db,bucket,tenant,actor,profile="legacy"}){
 need(scopePattern.test(tenant)&&actor===tenant.replace(/-tenant$/,"-user"),"export_cleanup_scope");
 need(profile==="legacy"||profile==="compatible","export_storage_profile_invalid");
 const compatible=profile==="compatible";
 const targetDatabase=compatible?compatibleDatabase:database,targetBucket=compatible?compatibleBucket:bucketName;
 const databasePath=root+"/d1/database/"+targetDatabase,bucketPath=root+"/r2/buckets/"+targetBucket;
 const draftsTable=compatible?"ai_document_drafts":"ai_document_drafts_staging";
 const scopedTables=compatible?["ai_document_export_jobs","ai_document_export_quota",draftsTable]:["ai_document_export_jobs",draftsTable];
 const inventoryTables=compatible?[...scopedTables,"ai_document_erasure_fences"]:scopedTables;
 const expectedSchema=compatible?qualifyCompatibleSchema().fingerprint:null;
 const scope=[tenant,actor],prefix="ai-exports/"+tenant+"/";
 async function query(sql,params=[]){
  const r=(await readApi("POST",databasePath+"/query",{sql,params})).result;
  need(Array.isArray(r)&&r.length===1&&r[0]?.success===true&&Array.isArray(r[0].results),"export_readback_unverified");
  return r[0].results;
 }
 async function count(table,scoped=false){
  const n=(await query("SELECT count(*) AS n FROM "+table+(scoped?" WHERE tenant_id=? AND actor_id=?":""),scoped?scope:[]))[0]?.n;
  need(Number.isSafeInteger(n)&&n>=0,"export_count_unverified");return n;
 }
 async function privateBucket(){
  const managed=(await storageApi("GET",bucketPath+"/domains/managed")).result,custom=(await storageApi("GET",bucketPath+"/domains/custom")).result;
  need(managed?.enabled===false&&Array.isArray(custom?.domains)&&custom.domains.length===0,"export_bucket_not_private");
 }
 async function list(scoped=false){
  let rows;
  if(compatible){
   const listed=await bucket.list({limit:100,...(scoped?{prefix}:{})});
   need(listed?.truncated===false&&!listed.cursor,"export_object_inventory_unverified");
   rows=listed.objects;
  }else{
   rows=(await storageApi("GET",bucketPath+"/objects?per_page=100"+(scoped?"&prefix="+encodeURIComponent(prefix):""))).result;
  }
  need(Array.isArray(rows)&&rows.length<100,"export_object_inventory_unverified");
  if(scoped)need(rows.every(row=>typeof row.key==="string"&&row.key.startsWith(prefix)&&uuid.test(row.key.slice(prefix.length))),"export_object_scope_conflict");
  return rows;
 }
 async function verifyStorage(){
  const identity=(await readApi("GET",databasePath)).result;
  need(identity?.uuid===targetDatabase&&identity.name===targetBucket,"export_database_identity");
  if(compatible)need(schemaFingerprint(await query(SCHEMA_QUERY))===expectedSchema,"export_schema_identity");
  await privateBucket();
 }
 async function verifyEmpty(){
  await verifyStorage();
  for(const table of inventoryTables)need(await count(table)===0,"export_inventory_not_empty");
  need((await list()).length===0,"export_inventory_not_empty");
 }
 return Object.freeze({
  verifyEmpty,
  async evidence(){
   const drafts=await count(draftsTable,true);
   const linked=(await query(`SELECT count(*) AS n FROM ${draftsTable} r
     JOIN ${draftsTable} p ON p.tenant_id=r.tenant_id AND p.actor_id=r.actor_id
       AND p.conversation_id=r.conversation_id AND p.message_id=r.previous_message_id
     WHERE r.tenant_id=? AND r.actor_id=? AND p.previous_message_id IS NULL`,scope))[0]?.n;
   need(Number.isSafeInteger(linked)&&linked>=0,"export_revision_unverified");
   return {drafts,linkedRevisions:linked};
  },
  async cleanup(){
   await verifyStorage();
   const objects=await list(true);
   for(const row of objects)await bucket.delete(row.key);
   for(const table of scopedTables){
    const result=await db.prepare("DELETE FROM "+table+" WHERE tenant_id=? AND actor_id=?").bind(...scope).run();
    need(result?.success===true,"export_delete_unverified");
    need(await count(table,true)===0,"export_scoped_rows_remain");
   }
   need((await list(true)).length===0,"export_scoped_objects_remain");
   await verifyEmpty();
  }
 });
}
// Dependency-injected lifecycle: deterministic failure/rollback tests invoke this
// seam without network, timers, provider calls or production bindings.
export async function runDocumentWindowLifecycle({deadline,assertMain,activate,restore,verifyActive,verifyRestored,verifyAuthCleanup=async()=>{},control,storage,qualifyStorageWrites,now=Date.now,wait=sleep,report=()=>{}}){
 let seeded=false,activated=false,primary=null,evidence=null,stage="storage_preflight";
 const failures=[];
 const attempt=async(label,fn)=>{try{return await fn()}catch{failures.push(label);report({phase:"document_window_recovery_step_failed",step:label});return null}};
 try{
  await storage.verifyEmpty();
  stage="main_before_activation";await assertMain();
  if(qualifyStorageWrites){
   stage="storage_write_qualification";await qualifyStorageWrites();await storage.verifyEmpty();
   report({phase:"document_window_direct_storage_qualified"});
   stage="main_before_activation";await assertMain();
  }
  stage="activation";const versions=await activate();
  activated=true;
  stage="active_readback";await verifyActive(versions);
  stage="main_before_seed";await assertMain();
  need(deadline-now()>=90000,"document_window_too_short");
  seeded=true; // network response may be lost after a successful create
  stage="fixture_create";await control("create");
  stage="fixture_status";const created=await control("status");
  need(created?.sessions===1&&created.budgets===1&&created.tenants===1&&created.users===1&&created.reservations===0,"document_window_seed_unverified");
  report({phase:"hosted_document_window_open",url:origin+"/dock-staging/sign-in",expiresAt:new Date(deadline).toISOString(),maxProviderRequests:2,budgetReservationMicroUsd:200000});
  stage="browser_window";await wait(Math.max(0,deadline-now()));
  stage="final_status";const status=await control("status");
  stage="browser_evidence";evidence={...await storage.evidence(),reservations:status.reservations,knownUsage:status.knownUsage};
  report({phase:"hosted_document_window_evidence",...evidence,physicalBrowserDownload:"operator_confirmation_required"});
 }catch(error){
  primary=error;
  const activation=stage==="activation"?readDockActivationFailure(error):undefined;
  report({phase:"document_window_primary_failure",stage,...(activation?{activation}:{})});
 }
 finally{
  // First revoke the exact session even if create was ambiguous. Disable the
  // provider with the pinned rollback before deleting accounting and drafts.
  if(seeded)await attempt("revoke",async()=>{
   await control("revoke");need((await control("status")).sessions===0,"revocation_unverified");
  });
  const stopped=await attempt("backend_rollback",async()=>{await restore(["backend"]);return true});
  if(seeded&&stopped){
   // Deadline blocks fresh requests. Allow bounded in-flight provider work
   // to finish (the model request has an 18-second timeout).
   await attempt("drain",async()=>{await wait(Math.max(0,deadline-now())+45000);return true});
   if(!failures.includes("drain")&&!failures.includes("revoke")){
    await attempt("export_cleanup",()=>storage.cleanup());
    await attempt("native_cleanup",()=>control("cleanup"));
   }
  }
  // Always attempt workspace restoration, even if earlier cleanup fails.
  await attempt("workspace_rollback",()=>restore(["workspace","backend"]));
  await attempt("rollback_readback",verifyRestored);
  if(seeded)await attempt("settle_readback",async()=>{await wait(5000)});
  await attempt("export_readback",()=>storage.verifyEmpty());
  await attempt("auth_readback",verifyAuthCleanup);
  if(failures.length)throw Error("document_window_recovery_required:"+failures.join(","));
 }
 if(primary)throw primary;
 need(activated&&evidence,"document_window_evidence_missing");
 need(evidence.drafts===2&&evidence.linkedRevisions===1&&evidence.reservations===2&&evidence.knownUsage===2,"document_window_browser_actions_incomplete");
 return {...evidence,ok:true,syntheticCleanup:true,rollbackVerified:true,accessRevoked:true,physicalBrowserDownload:"operator_confirmation_required",productionReady:false};
}
// Only fixed labels and bounded transport metadata are emitted. In particular,
 // never log the response text, Access headers, control credential or JWT.
const controlOutcomes=new Set(["ok","body_rejected","window_batch_unverified","window_counts_unverified","window_database_identity","window_identity_conflict","window_scope","window_create_denied","window_create_unverified","window_revocation_unverified","window_cleanup_not_revoked","window_cleanup_unverified","window_mutation_error"]);
export function createDocumentWindowControlClient({serviceAuth,controlToken,fetchImpl=fetch,report=()=>{}}){
 return async action=>{
  need(["create","status","revoke","cleanup","export_inventory","export_evidence","export_cleanup","export_qualify"].includes(action),"document_window_control_action_invalid");
  let response;
  try{
   response=await fetchImpl(origin+"/dock-staging/document-window-control",{method:"POST",headers:{
    "CF-Access-Client-Id":serviceAuth.clientId,"CF-Access-Client-Secret":serviceAuth.clientSecret,
    origin,"x-dock-rehearsal-action":action,"x-dock-rehearsal-control":controlToken
   },redirect:"manual",signal:AbortSignal.timeout(30000)});
  }catch{
   report({phase:"document_window_control_transport_failed",action});
   throw Error("document_window_control_"+action+"_transport_failed");
  }
  const ray=response.headers.get("cf-ray")??"",mark=response.headers.get("x-dock-document-window-result");
  report({phase:"document_window_control_response",action,status:response.status,
   ...(/^[a-f0-9]{16,32}(?:-[A-Z]{3})?$/.test(ray)?{rayId:ray}:{}),outcome:controlOutcomes.has(mark)?mark:"unmarked"});
  need(response.status===200,"document_window_control_"+action+"_http_"+response.status);
  const data=await response.json().catch(()=>null);
  need(data?.ok===true,"document_window_control_unverified");return data;
 };
}

export function createDocumentWindowStorageControlClient({control}={}){
 need(typeof control==="function","document_window_storage_control_required");
 const zero=async()=>{
  const result=await control("export_inventory");
  need(result?.ok===true&&result.erasureFences===0&&result.objects===0&&Object.values(result.counts??{}).length===3&&Object.values(result.counts).every(n=>n===0),"document_window_remote_inventory_not_empty");
 };
 return Object.freeze({
  async verifyEmpty(){await zero();},
  async evidence(){
   const result=await control("export_evidence");
   need(result?.ok===true&&Number.isSafeInteger(result.drafts)&&Number.isSafeInteger(result.linkedRevisions),"document_window_remote_evidence_unverified");
   return {drafts:result.drafts,linkedRevisions:result.linkedRevisions};
  },
  async qualifyWrites(){await zero();const result=await control("export_qualify");need(result?.ok===true,"document_window_remote_write_qualification_failed");},
  async cleanup(){
   const result=await control("export_cleanup");
   need(result?.ok===true&&result.remaining?.erasureFences===0&&result.remaining?.objects===0&&Object.values(result.remaining?.counts??{}).length===3&&Object.values(result.remaining.counts).every(n=>n===0),"document_window_remote_cleanup_unverified");
   return result;
  }
 });
}

// Wrangler may fail before lifecycle/rollback begins. Never echo its message,
// stack, request, response body, headers or arbitrary error attributes.
export async function openDocumentWindowStorage(openStorage,report){
 try{return await openStorage()}
 catch(error){
  const phase="document_window_remote_proxy_failed";
  const transportCodes=new Set(["ETIMEDOUT","ECONNRESET","ECONNREFUSED","ENOTFOUND","EAI_AGAIN","UND_ERR_CONNECT_TIMEOUT"]);
  const apiCodes=new Set([10000,10001,9109]);
  let status,apiCode,transportCode;
  try{
   let current=error;
   const seen=new Set();
   for(let depth=0;depth<4&&current&&typeof current==="object"&&!seen.has(current);depth++){
    seen.add(current);
    for(const value of [current.status,current.statusCode,current.response?.status]){
     if(status===undefined&&Number.isInteger(value)&&value>=400&&value<=599)status=value;
    }
    if(apiCode===undefined&&apiCodes.has(current.code))apiCode=current.code;
    if(transportCode===undefined&&transportCodes.has(current.code))transportCode=current.code;
    current=current.cause;
   }
  }catch{/* unexpected exception shape: retain only bounded fields already observed */}
  const category=status===401||status===403?"http_denied":
   status===404?"http_not_found":status===429?"http_rate_limited":
   status>=500?"http_upstream":status!==undefined?"http_other":
   apiCode!==undefined?"api_error":transportCode!==undefined?"transport":"unclassified";
  report({phase,category,...(status!==undefined?{status}:{}),
   ...(apiCode!==undefined?{apiCode}:{}),...(transportCode!==undefined?{transportCode}:{})});
  throw Error(phase);
 }
}
export async function runDockDocumentBrowserWindow({api,readApi,storageApi,openStorage,emails,testerSlot,expectedVersion,expectedBackendVersion,sessionSecret,serviceAuth,assertMain,activate,restore,fetchImpl=fetch,profile="legacy"}){
 need(profile==="legacy"||profile==="compatible","export_storage_profile_invalid");
 const compatible=profile==="compatible";
 const testerEmail=selectDocumentWindowTester(emails,testerSlot);
 need(serviceAuth?.tokenId&&serviceAuth.clientId&&serviceAuth.clientSecret,"document_window_service_identity_required");
 await assertMain();
 const readiness={api,emails,expectedVersion,expectedBackendVersion,serviceTokenId:serviceAuth.tokenId,includeAccessAudience:true};
 const baseline=await verifyActivationReadiness(readiness);
 need(baseline.databaseId===DATABASE_ID&&/^[a-f0-9]{64}$/.test(baseline.accessAudience??""),"document_window_baseline_unverified");
 const db=createDockStagingD1(api);
 const marker=await db.prepare("SELECT database_id,environment FROM dock_staging_identity WHERE id=1").bind().first();
 need(marker?.database_id===DATABASE_ID&&marker.environment==="dock-hosted-staging","document_window_auth_db_identity");
 const bookmark=(await api("GET",root+"/d1/database/"+DATABASE_ID+"/time_travel/bookmark")).result?.bookmark;
 need(typeof bookmark==="string"&&bookmark.length>0,"document_window_recovery_bookmark_required");
 const exportDatabase=compatible?compatibleDatabase:database;
 const exportBookmark=(await readApi("GET",root+"/d1/database/"+exportDatabase+"/time_travel/bookmark")).result?.bookmark;
 need(typeof exportBookmark==="string"&&exportBookmark.length>0,"document_window_export_recovery_bookmark_required");
 const schema=await db.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE (type='table' AND name IN
 ('ai_monthly_budget','ai_budget_reservation','ai_usage_journal')) OR (type='trigger' AND name='ai_budget_reservation_guard') OR
 (type='index' AND name='ai_usage_journal_tenant_date')`).bind().first();
 need(schema?.n===5,"document_window_existing_budget_schema_required");
 const authTables=["tenants","users","memberships","sessions","app_state","ai_monthly_budget","ai_budget_reservation","ai_usage_journal"];
 const authSnapshot=async()=>{
  const values=[];
  for(const table of authTables){
   const n=(await db.prepare("SELECT count(*) AS n FROM "+table).bind().first())?.n;
   need(Number.isSafeInteger(n)&&n>=0,"document_window_auth_inventory_unverified");values.push(n);
  }
  return values;
 };
 const before=await authSnapshot();
 const suffix=randomBytes(16).toString("hex"),tenant="dock-fixture-"+suffix+"-tenant",actor=tenant.replace(/-tenant$/,"-user");
 const ticket="dock-test-"+randomBytes(32).toString("hex");
 const documentWindow={deadline:Date.now()+600000,invitation:ticket,testerEmail,control:randomBytes(32).toString("hex"),
  hash:createHmac("sha256",sessionSecret).update(ticket).digest("hex"),csrf:randomBytes(32).toString("hex")};
 console.log(JSON.stringify({phase:"document_window_recovery_scope",syntheticTenant:tenant,syntheticActor:actor,rollbackVersions:baseline.rollbackVersions,deadline:new Date(documentWindow.deadline).toISOString()}));
 const control=createDocumentWindowControlClient({serviceAuth,controlToken:documentWindow.control,fetchImpl,
  report:result=>console.log(JSON.stringify(result))});
 let proxy=null;
 let storage;
 if(compatible){
  storage=createDocumentWindowStorageControlClient({control});
 }else{
  proxy=await openDocumentWindowStorage(()=>openStorage({tenant,actor}),result=>console.log(JSON.stringify(result)));
  storage=createDocumentWindowStorage({readApi,storageApi,db:proxy.env.AI_EXPORT_DB,bucket:proxy.env.EXPORTS,tenant,actor,profile});
 }
 try{
  const checked=async pins=>{
   const result=await verifyActivationReadiness({...readiness,expectedVersion:pins.workspace,expectedBackendVersion:pins.backend});
   need(result.rollbackVersions.workspace===pins.workspace&&result.rollbackVersions.backend===pins.backend,"document_window_version_readback");
  };
  const verifyActive=async pins=>{
   await checked(pins);
   if(!compatible)return;
   const version=(await api("GET",root+"/workers/scripts/"+PRIVATE_DOCK_BACKEND+"/versions/"+pins.backend)).result;
   const bindings=version?.resources?.bindings;
   need(version?.id===pins.backend&&Array.isArray(bindings),"compatible_document_backend_binding_readback");
   const storage=bindings.filter(b=>b.type==="d1"||b.type==="r2_bucket").map(b=>[b.name,b.type,b.type==="d1"?b.id:b.bucket_name]).sort((a,b)=>a[0].localeCompare(b[0]));
   need(JSON.stringify(storage)===JSON.stringify([
    ["AI_BUDGET_DB","d1",DATABASE_ID],["AI_EXPORT_DB","d1",compatibleDatabase],
    ["DB","d1",DATABASE_ID],["EXPORTS","r2_bucket",compatibleBucket]
   ]),"compatible_document_backend_binding_readback");
  };
  return await runDocumentWindowLifecycle({deadline:documentWindow.deadline,assertMain,storage,control,
   qualifyStorageWrites:compatible?()=>storage.qualifyWrites():(proxy?.qualifyWrites?()=>proxy.qualifyWrites():undefined),
   activate:()=>activate({suffix,accessAudience:baseline.accessAudience,documentWindow}),
   restore:roles=>restore(baseline.rollbackVersions,roles),verifyActive,verifyRestored:()=>checked(baseline.rollbackVersions),
   verifyAuthCleanup:async()=>{
    need(JSON.stringify(await authSnapshot())===JSON.stringify(before),"document_window_auth_baseline_changed");
    const counts=await db.prepare(`SELECT
     (SELECT count(*) FROM tenants WHERE id=?)
     +(SELECT count(*) FROM users WHERE id=?)
     +(SELECT count(*) FROM sessions WHERE tenant_id=? OR user_id=?)
     +(SELECT count(*) FROM memberships WHERE tenant_id=? OR user_id=?)
     +(SELECT count(*) FROM app_state WHERE tenant_id=?)
     +(SELECT count(*) FROM ai_monthly_budget WHERE tenant_id=?)
     +(SELECT count(*) FROM ai_budget_reservation WHERE tenant_id=?)
     +(SELECT count(*) FROM ai_usage_journal WHERE tenant_id=?) AS n`).bind(tenant,actor,tenant,actor,tenant,actor,tenant,tenant,tenant,tenant).first();
    need(counts?.n===0,"document_window_auth_fixture_remains");
   },
   report:result=>console.log(JSON.stringify(result))});
 }finally{await proxy?.dispose()}
}
