import assert from "node:assert/strict";
import {test} from "node:test";
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {DatabaseSync} from "node:sqlite";
import {ACCOUNT,DATABASE,BUCKET,LEGACY_DATABASE,CORE_DATABASE,AUTH_DATABASE,SCHEMA_SHA256,SCHEMA_PATH,
 SCHEMA_QUERY,BASELINES,profile,qualifyCompatibleSchema,schemaFingerprint} from "../scripts/ai-export-compatible-staging-profile.mjs";
import {AUTHORIZATION,RECOVERY,DIAGNOSTIC_AUTHORIZATION,DIAGNOSTIC_RECOVERY,CompatibleHttpError,validateCompatibleDispatch,prepareCompatibleSchema,applyCompatibleSchema,verifyCompatibleIsolation,diagnoseCompatibleSchema} from "../scripts/apply-ai-export-compatible-staging-schema.mjs";
import {productionExportStorageReady,PRODUCTION_EXPORT_BUCKET,PRODUCTION_PDF_ORIGIN} from "../cloudflare/src/ai-export-production-draft-source.js";

const ddl=readFileSync(SCHEMA_PATH,"utf8");
const sha="a".repeat(40);
const env={GITHUB_REPOSITORY:"adinosassist-stack/botswana-compliance-platform",GITHUB_REF:"refs/heads/main",GITHUB_EVENT_NAME:"workflow_dispatch",
 GITHUB_ACTOR:"adinosassist-stack",GITHUB_TRIGGERING_ACTOR:"adinosassist-stack",GITHUB_RUN_ATTEMPT:"1",GITHUB_RUN_ID:"123",
 GITHUB_SHA:sha,EXPECTED_MAIN_SHA:sha,EXPECTED_DATABASE_ID:DATABASE,EXPECTED_SCHEMA_SHA256:SCHEMA_SHA256,
 AUTHORIZATION,RECOVERY_ACCEPTANCE:RECOVERY,AI_EXPORT_STAGING_D1_READ_TOKEN:"synthetic-read",AI_EXPORT_STAGING_D1_WRITE_TOKEN:"synthetic-write",
 DOCK_STAGING_METADATA_TOKEN:"synthetic-worker-and-bucket",AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN:"synthetic-r2-metadata"};

test("new isolated staging store is explicitly excluded from the production storage gate",()=>{
 const store={prepare(){}},db={prepare(){}},bucket={put(){},get(){},head(){},delete(){},list(){}};
 const production={APP_ENV:"production",PUBLIC_ORIGIN:PRODUCTION_PDF_ORIGIN,AI_EXPORT_PRODUCTION_BUCKET:PRODUCTION_EXPORT_BUCKET,
  DB:db,AI_EXPORT_DB:store,EXPORTS:bucket,EVIDENCE:{}};
 for(const id of [DATABASE,DATABASE.toUpperCase(),LEGACY_DATABASE,CORE_DATABASE])
  assert.equal(productionExportStorageReady({...production,AI_EXPORT_PRODUCTION_DATABASE_ID:id}),false);
 assert.equal(productionExportStorageReady({...production,AI_EXPORT_PRODUCTION_DATABASE_ID:"11111111-2222-4333-8444-555555555555"}),true);
 assert.equal(productionExportStorageReady({...production,APP_ENV:"staging",PUBLIC_ORIGIN:profile.backendOrigin,AI_EXPORT_PRODUCTION_DATABASE_ID:DATABASE}),false);
});
test("review-only profile uses existing isolated Dock Workers and remains wholly inert",()=>{
 assert.equal(profile.APP_ENV,"staging");
 assert.equal(profile.workspace.DB,AUTH_DATABASE);
 assert.equal(profile.backend.DB,AUTH_DATABASE);
 assert.equal(profile.backend.AI_EXPORT_DB,DATABASE);
 assert.equal(profile.backend.EXPORTS,BUCKET);
 assert.equal(profile.workspace.STAGING_AI,profile.backend.worker);
 assert.notEqual(profile.backend.DB,profile.backend.AI_EXPORT_DB);
 for(const key of ["runtimeMounted","productionReady","authorizedToDeploy","publicRoutes","workersDev","previewUrls"])
  assert.equal(profile[key],false);
 assert.ok(Object.values(profile.flags).every(x=>x==="false"));
});
test("exact reviewed schema yields fourteen objects, six triggers and stable exact inventory",()=>{
 const plan=qualifyCompatibleSchema({ddl});
 assert.equal(plan.objects,14);
 assert.equal(plan.approvedToApply,false);
 assert.equal(plan.productionReady,false);
 for(const change of [{accountId:"bad"},{databaseId:LEGACY_DATABASE},{databaseId:CORE_DATABASE},{databaseId:AUTH_DATABASE},
   {bucket:"bw-ai-exports-production"},{appEnv:"production"},{ddl:ddl+"\n"},{expectedSha256:"0".repeat(64)}])
  assert.throws(()=>qualifyCompatibleSchema({ddl,...change}));
 const db=new DatabaseSync(":memory:");
 try{
  db.exec(ddl);
  assert.equal(schemaFingerprint(db.prepare(SCHEMA_QUERY).all()),plan.fingerprint);
  db.exec("CREATE TABLE unexpected(x TEXT)");
  assert.notEqual(schemaFingerprint(db.prepare(SCHEMA_QUERY).all()),plan.fingerprint);
 }finally{db.close()}
});
test("only owner first-attempt exact main dispatch with distinct credentials and recovery authorization is eligible",()=>{
 assert.equal(validateCompatibleDispatch(env,ddl).approvedToApply,false);
 for(const change of [{GITHUB_REPOSITORY:"other/example"},{GITHUB_EVENT_NAME:"pull_request"},{GITHUB_REF:"refs/heads/branch"},
 {GITHUB_ACTOR:"thusico"},{GITHUB_TRIGGERING_ACTOR:"thusico"},{GITHUB_RUN_ATTEMPT:"2"},{GITHUB_RUN_ID:""},
 {EXPECTED_MAIN_SHA:"b".repeat(40)},{EXPECTED_DATABASE_ID:LEGACY_DATABASE},{EXPECTED_DATABASE_ID:CORE_DATABASE},
 {EXPECTED_SCHEMA_SHA256:"0".repeat(64)},{AUTHORIZATION:"DO_NOT_RUN"},{RECOVERY_ACCEPTANCE:"DO_NOT_RUN"},
 {AI_EXPORT_STAGING_D1_WRITE_TOKEN:env.AI_EXPORT_STAGING_D1_READ_TOKEN}])
  assert.throws(()=>validateCompatibleDispatch({...env,...change},ddl));
});
function isolationFixture(change={}){
 const calls=[];
 const request=async(path,query)=>{
  calls.push({path,query});
  if(path.endsWith("/domains/managed"))return {enabled:change.public??false};
  if(path.endsWith("/domains/custom"))return {domains:change.custom??[]};
  if(path.endsWith("/objects"))return {result:change.objects??[],result_info:{is_truncated:change.truncated??false,cursor:change.cursor}};
  if(path==="/r2/buckets/"+BUCKET)return {name:change.bucket??BUCKET};
  const name=path.split("/")[3];
  if(path.endsWith("/deployments"))return {deployments:[{versions:[{version_id:change.version??BASELINES[name],percentage:100}]}]};
  if(path.endsWith("/settings")){
   const d1=(name,id)=>({name,type:"d1",id});
   const r2=(name,bucket_name)=>({name,type:"r2_bucket",bucket_name});
   const bindings=name==="bw-compliance-os"?[d1("DB",CORE_DATABASE),r2("EVIDENCE","bw-compliance-evidence")]:
    name==="bw-dock-private-ai-staging"&&change.legacyDock?[d1("DB",AUTH_DATABASE),d1("AI_BUDGET_DB",AUTH_DATABASE),
     d1("AI_EXPORT_DB",LEGACY_DATABASE),r2("EXPORTS","bw-ai-exports-staging")]:[d1("DB",AUTH_DATABASE)];
   if(change.binding)bindings.push(change.binding);
   if(change.dockBinding&&name==="bw-dock-private-ai-staging")bindings.push(change.dockBinding);
   if(change.wrongCore&&name==="bw-compliance-os")bindings[0].id=LEGACY_DATABASE;
   return {bindings};
  }
  throw Error("unexpected read");
 };
 return {calls,request};
}
test("private metadata and all three original active version pins must match",async()=>{
 const f=isolationFixture();
 assert.equal(await verifyCompatibleIsolation(f.request),true);
 assert.equal(f.calls.length,10);
 for(const change of [{public:true},{custom:[{}]},{objects:[{}]},{truncated:true},{cursor:"next"},{version:"different"},{bucket:"other"},
  {wrongCore:true},{binding:{type:"d1",id:DATABASE}},{binding:{type:"r2_bucket",bucket_name:BUCKET}}])
  await assert.rejects(()=>verifyCompatibleIsolation(isolationFixture(change).request));
});
test("compatible staging isolation requires the pinned Dock version's DB-only storage bindings",async()=>{
 await assert.rejects(()=>verifyCompatibleIsolation(isolationFixture({legacyDock:true}).request));
 for(const dockBinding of [
  {name:"UNEXPECTED_D1",type:"d1",id:AUTH_DATABASE},
  {name:"UNEXPECTED_R2",type:"r2_bucket",bucket_name:"other-private-bucket"},
  {name:"EXPORTS",type:"plain_text"},
  {name:"DB",type:"d1",id:AUTH_DATABASE}
 ]){
  const f=isolationFixture({dockBinding});
  await assert.rejects(()=>verifyCompatibleIsolation(f.request));
 }
});
function fixture(t,{occupied=false,badId=false,missingBookmark=false,writeError=false,afterDrift=false}={}){
 const db=new DatabaseSync(":memory:");
 t.after(()=>db.close());
 if(occupied)db.exec("CREATE TABLE unexpected(x)");
 const calls=[];
 const request=async(path,token,sql)=>{
  calls.push({path,token,sql});
  if(path==="")return {uuid:badId?LEGACY_DATABASE:DATABASE,name:BUCKET};
  if(path==="/time_travel/bookmark")return missingBookmark?{}:{bookmark:"synthetic-bookmark"};
  if(sql===ddl){
   assert.equal(token,env.AI_EXPORT_STAGING_D1_WRITE_TOKEN);
   if(writeError)throw Error("ambiguous mutation");
   db.exec(ddl);
   if(afterDrift)db.exec("CREATE TABLE unexpected(x)");
   return [{success:true,results:[]}];
  }
  assert.equal(token,env.AI_EXPORT_STAGING_D1_READ_TOKEN);
  return [{success:true,results:db.prepare(sql).all().map(row=>({...row}))}];
 };
 const options={env,ddl,request,verifyMain:async()=>{calls.push({main:true})},
  verifyIsolation:async()=>{calls.push({isolation:true});return true}};
 const writes=()=>calls.filter(c=>c.sql===ddl).length;
 return {options,db,calls,writes};
}
test("prepare has zero DDL writes; matching preapply receipt gates one exact write and full readback",async t=>{
 const f=fixture(t);
 const receipt=await prepareCompatibleSchema(f.options);
 assert.equal(f.writes(),0);
 assert.equal(receipt.databaseId,DATABASE);
 assert.equal(receipt.bookmark,"synthetic-bookmark");
 assert.equal(receipt.runId,env.GITHUB_RUN_ID);
 const result=await applyCompatibleSchema({...f.options,receipt});
 assert.equal(f.writes(),1);
 assert.equal(result.objects,14);
 assert.equal(result.rows,0);
 assert.equal(result.productionReady,false);
 // No repeat or automatic reapply even if someone reuses the same receipt.
 await assert.rejects(()=>applyCompatibleSchema({...f.options,receipt}));
 assert.equal(f.writes(),1);
});
test("observed D1 reserved system table is not an application object before or after exact schema apply",async t=>{
 const f=fixture(t);
 // Reproduce the sqlite_master row observed in the empty remote D1 database.
 f.db.exec("CREATE TABLE _cf_KV (\n        key TEXT PRIMARY KEY,\n        value BLOB\n      ) WITHOUT ROWID");
 assert.equal(f.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='_cf_KV'").get().n,1);
 const receipt=await prepareCompatibleSchema(f.options);
 assert.equal(f.writes(),0);
 assert.equal(receipt.baselineFingerprint,schemaFingerprint([]));
 const result=await applyCompatibleSchema({...f.options,receipt});
 assert.equal(f.writes(),1);
 assert.equal(result.objects,14);
 assert.equal(result.rows,0);
 assert.equal(f.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='_cf_KV'").get().n,1);
});
test("only the exact reserved table names are excluded; lookalikes and non-table objects still block",async t=>{
 for(const statement of ["CREATE TABLE _cf_KV_extra(x)", "CREATE TABLE _cf_unexpected(x)", "CREATE VIEW _cf_KV AS SELECT 1 AS x"]){
  const f=fixture(t);
  f.db.exec(statement);
  await assert.rejects(()=>prepareCompatibleSchema(f.options),/staging target not empty/);
  assert.equal(f.writes(),0);
 }
});
test("wrong database, occupied store, missing bookmark or unverified isolation stops prepare",async t=>{
 for(const opt of [{badId:true},{occupied:true},{missingBookmark:true}]){
  const f=fixture(t,opt);
  await assert.rejects(()=>prepareCompatibleSchema(f.options));
  assert.equal(f.writes(),0);
 }
 const f=fixture(t);
 await assert.rejects(()=>prepareCompatibleSchema({...f.options,verifyIsolation:async()=>false}));
 assert.equal(f.writes(),0);
});
test("missing/mismatched receipt, stale main, baseline or isolation drift stops before write",async t=>{
 const f=fixture(t);
 const receipt=await prepareCompatibleSchema(f.options);
 for(const bad of [null,{...receipt,runId:"124"},{...receipt,databaseId:LEGACY_DATABASE},{...receipt,sourceSha:"b".repeat(40)},
  {...receipt,bookmark:""},{...receipt,baselineFingerprint:"0".repeat(64)}])
  await assert.rejects(()=>applyCompatibleSchema({...f.options,receipt:bad}));
 await assert.rejects(()=>applyCompatibleSchema({...f.options,receipt,verifyMain:async()=>{throw Error("stale")}}));
 await assert.rejects(()=>applyCompatibleSchema({...f.options,receipt,verifyIsolation:async()=>false}));
 f.db.exec("CREATE TABLE unexpected(x)");
 await assert.rejects(()=>applyCompatibleSchema({...f.options,receipt}));
 assert.equal(f.writes(),0);
});
test("ambiguous write or wrong postapply inventory stops without retries",async t=>{
 for(const opt of [{writeError:true},{afterDrift:true}]){
  const f=fixture(t,opt);
  const receipt=await prepareCompatibleSchema(f.options);
  await assert.rejects(()=>applyCompatibleSchema({...f.options,receipt}));
  assert.equal(f.writes(),1);
 }
});

const diagnosticEnv={...env,AUTHORIZATION:DIAGNOSTIC_AUTHORIZATION,RECOVERY_ACCEPTANCE:DIAGNOSTIC_RECOVERY,
 DOCK_STAGING_METADATA_TOKEN:"synthetic-worker-and-bucket",
 AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN:"synthetic-r2-metadata"};
test("diagnostic performs only the original preflight reads and never returns a receipt or bookmark value",async t=>{
 const f=fixture(t),isolation=isolationFixture();
 const result=await diagnoseCompatibleSchema({...f.options,env:diagnosticEnv,verifyIsolation:check=>verifyCompatibleIsolation(isolation.request,check)});
 assert.deepEqual(result,{mode:"compatible_staging_read_only",stagingOnly:true,production:false,schemaWrites:0,receiptPersisted:false,status:"passed",bookmarkAvailable:true});
 assert.equal(f.writes(),0);
 assert.equal(isolation.calls.length,10);
 assert.deepEqual(f.calls.filter(x=>x.path!==undefined),[
  {path:"",token:env.AI_EXPORT_STAGING_D1_WRITE_TOKEN,sql:undefined},
  {path:"",token:env.AI_EXPORT_STAGING_D1_READ_TOKEN,sql:undefined},
  {path:"/query",token:env.AI_EXPORT_STAGING_D1_READ_TOKEN,sql:SCHEMA_QUERY},
  {path:"/query",token:env.AI_EXPORT_STAGING_D1_READ_TOKEN,sql:"PRAGMA quick_check"},
  {path:"/time_travel/bookmark",token:env.AI_EXPORT_STAGING_D1_READ_TOKEN,sql:undefined}
 ]);
 assert.equal(f.calls.filter(x=>x.main).length,2);
 assert.equal(f.db.prepare(SCHEMA_QUERY).all().length,0);
 assert.ok(!JSON.stringify(result).includes("synthetic-bookmark"));
});
test("diagnostic has distinct authorization; no apply, receipt preparation, or invalid dispatch may act",async t=>{
 const f=fixture(t);
 for(const change of [{AUTHORIZATION:AUTHORIZATION},{RECOVERY_ACCEPTANCE:RECOVERY},{GITHUB_RUN_ATTEMPT:"2"},
  {EXPECTED_DATABASE_ID:CORE_DATABASE},{GITHUB_ACTOR:"thusico"},{EXPECTED_MAIN_SHA:"b".repeat(40)}]){
  const result=await diagnoseCompatibleSchema({...f.options,env:{...diagnosticEnv,...change}});
  assert.equal(result.status,"failed");assert.equal(result.stage,"dispatch_and_schema_qualification");
 }
 for(const [change,stage] of [
  [{AI_EXPORT_STAGING_D1_READ_TOKEN:""},"d1_read_credential_present"],
  [{AI_EXPORT_STAGING_D1_WRITE_TOKEN:""},"d1_write_credential_present"],
  [{AI_EXPORT_STAGING_D1_WRITE_TOKEN:env.AI_EXPORT_STAGING_D1_READ_TOKEN},"d1_credential_separation"],
  [{DOCK_STAGING_METADATA_TOKEN:""},"metadata_credential_present"],
  [{AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN:""},"r2_metadata_credential_present"],
  [{AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN:diagnosticEnv.DOCK_STAGING_METADATA_TOKEN},"metadata_credential_separation"],
  [{AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN:env.AI_EXPORT_STAGING_D1_READ_TOKEN},"metadata_credential_separation"]]){
  const result=await diagnoseCompatibleSchema({...f.options,env:{...diagnosticEnv,...change}});
  assert.equal(result.stage,stage);assert.equal(result.status,"failed");
 }
 assert.equal(f.calls.length,0);
 await assert.rejects(()=>prepareCompatibleSchema({...f.options,env:diagnosticEnv}));
 const receipt=await prepareCompatibleSchema(f.options);
 const reads=f.calls.length;
 await assert.rejects(()=>applyCompatibleSchema({...f.options,env:diagnosticEnv,receipt}));
 assert.equal(f.calls.length,reads);
 assert.equal(f.writes(),0);
});
test("prepare and apply reject missing or reused metadata credentials before any remote operation",async t=>{
 const f=fixture(t);
 const receipt=await prepareCompatibleSchema(f.options);
 const reads=f.calls.length;
 for(const change of [
  {DOCK_STAGING_METADATA_TOKEN:""},
  {AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN:""},
  {AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN:env.DOCK_STAGING_METADATA_TOKEN},
  {DOCK_STAGING_METADATA_TOKEN:env.AI_EXPORT_STAGING_D1_WRITE_TOKEN}
 ]){
  const invalid={...f.options,env:{...env,...change}};
  await assert.rejects(()=>prepareCompatibleSchema(invalid));
  await assert.rejects(()=>applyCompatibleSchema({...invalid,receipt}));
 }
 assert.equal(f.calls.length,reads);
 assert.equal(f.writes(),0);
});
test("diagnostic identifies each isolated R2 and Worker check with safe status only",async t=>{
 for(const [path,stage] of [
  ["/r2/buckets/"+BUCKET,"r2_bucket_identity"],
  ["/r2/buckets/"+BUCKET+"/domains/managed","r2_managed_domain_private"],
  ["/r2/buckets/"+BUCKET+"/domains/custom","r2_no_custom_domains"],
  ["/r2/buckets/"+BUCKET+"/objects","r2_empty_object_listing"],
  ...Object.keys(BASELINES).flatMap(worker=>[
   ["/workers/scripts/"+worker+"/deployments","worker_version_"+worker],
   ["/workers/scripts/"+worker+"/settings","worker_bindings_"+worker]])]){
  const f=fixture(t),isolation=isolationFixture();
  const result=await diagnoseCompatibleSchema({...f.options,env:diagnosticEnv,
   verifyIsolation:check=>verifyCompatibleIsolation(async(p,q)=>{
    if(p===path){const error=new CompatibleHttpError(403);error.message="secret raw provider body";throw error;}
    return isolation.request(p,q);
   },check)});
  assert.equal(result.status,"failed");assert.equal(result.stage,stage);assert.equal(result.reason,"http_error");
  assert.equal(result.httpStatus,403);assert.ok(!JSON.stringify(result).includes("secret"));
  assert.equal(f.writes(),0);assert.ok(!f.calls.some(x=>x.path!==undefined));
 }
});
test("diagnostic distinguishes D1 identity, inventory, integrity and bookmark failures without raw errors",async t=>{
 for(const [match,stage] of [
  [(path,token)=>path===""&&token===env.AI_EXPORT_STAGING_D1_WRITE_TOKEN,"d1_write_credential_identity_get_only"],
  [(path,token)=>path===""&&token===env.AI_EXPORT_STAGING_D1_READ_TOKEN,"d1_read_identity"],
  [(path,token,sql)=>sql===SCHEMA_QUERY,"d1_empty_application_inventory"],
  [(path,token,sql)=>sql==="PRAGMA quick_check","d1_integrity"],
  [path=>path==="/time_travel/bookmark","d1_time_travel_bookmark"]]){
  const f=fixture(t);
  const result=await diagnoseCompatibleSchema({...f.options,env:diagnosticEnv,request:(...args)=>{
   if(match(...args))throw Error("unredacted secret raw response");
   return f.options.request(...args);
  }});
  assert.equal(result.stage,stage);assert.equal(result.reason,"operation_failed");
  assert.ok(!JSON.stringify(result).includes("secret"));assert.equal(result.schemaWrites,0);assert.equal(f.writes(),0);
 }
 const occupied=fixture(t,{occupied:true});
 const result=await diagnoseCompatibleSchema({...occupied.options,env:diagnosticEnv});
 assert.equal(result.stage,"d1_empty_application_inventory");assert.equal(result.reason,"contract_violation");
 assert.equal(occupied.writes(),0);
});
test("diagnostic checks current main before and after reads and never auto-retries",async t=>{
 for(const failAt of [1,2]){
  const f=fixture(t);let attempts=0;
  const result=await diagnoseCompatibleSchema({...f.options,env:diagnosticEnv,verifyMain:async()=>{
   if(++attempts===failAt)throw Error("private main mismatch");
  }});
  assert.equal(result.stage,failAt===1?"current_main_before_reads":"current_main_after_bookmark");
  assert.equal(attempts,failAt);assert.equal(f.writes(),0);
 }
});
test("CLI diagnostic converts a real HTTP response into a bounded stage and status without receipt or raw provider body",t=>{
 const script=fileURLToPath(new URL("../scripts/apply-ai-export-compatible-staging-schema.mjs",import.meta.url));
 const bin=mkdtempSync(join(tmpdir(),"r2-diagnostic-"));
 t.after(()=>rmSync(bin,{recursive:true,force:true}));
 const tokenId="d".repeat(32);
 const responses=[
  {Name:BUCKET,KeyCount:0,IsTruncated:false},
  {Name:BUCKET,KeyCount:1,IsTruncated:false,Contents:[{Key:"private object"}]},
  {Name:BUCKET,KeyCount:0,IsTruncated:true}
 ];
 const mockAws=join(bin,"aws");

 // Install a synthetic fetch before CLI startup. Any other request fails
 // locally; no network access or live credential is involved.
 const mock=`globalThis.fetch = async (url, init) => {
  const u = new URL(url);
  if (u.hostname === "api.github.com" && u.pathname.endsWith("/branches/main"))
   return Response.json({commit:{sha:${JSON.stringify(sha)}}});
  if (u.hostname === "api.cloudflare.com" && init.method === "GET"){
   const r2="/r2/buckets/${BUCKET}";
   if (u.pathname.endsWith(r2)||u.pathname.endsWith(r2+"/domains/managed")||u.pathname.endsWith(r2+"/domains/custom")){
    if(init.headers.Authorization!=="Bearer synthetic-r2-metadata") throw Error("unexpected R2 metadata credential");
    const result=u.pathname.endsWith("/managed")?{enabled:false}:u.pathname.endsWith("/custom")?{domains:[]}:{name:"${BUCKET}"};
    return Response.json({success:true,result});
   }
   if(u.pathname.endsWith("/tokens/verify")){
    if(init.headers.Authorization!=="Bearer synthetic-worker-and-bucket") throw Error("unexpected token verification credential");
    return Response.json({success:true,result:{id:"${tokenId}",status:"active"}});
   }
   if(u.pathname.endsWith("/workers/scripts/bw-compliance-os/deployments")){
    if(init.headers.Authorization!=="Bearer synthetic-worker-and-bucket") throw Error("unexpected Worker credential");
    return new Response("private provider message and secret value",{status:403});
   }
  }
  throw Error("Unexpected network call");
 };`;
 for(const [index,response] of responses.entries()){
  writeFileSync(mockAws,`#!${process.execPath}
 const assert=require("node:assert/strict");
 const {createHash}=require("node:crypto");
 assert.deepEqual(process.argv.slice(2),["s3api","list-objects-v2","--bucket","${BUCKET}","--max-keys","1","--endpoint-url","https://${ACCOUNT}.r2.cloudflarestorage.com","--region","auto","--no-paginate","--no-cli-pager","--output","json"]);
 assert.equal(process.env.AWS_ACCESS_KEY_ID,"${tokenId}");
 assert.equal(process.env.AWS_SECRET_ACCESS_KEY,createHash("sha256").update("synthetic-worker-and-bucket").digest("hex"));
 assert.equal(process.env.AWS_MAX_ATTEMPTS,"1");
 assert.equal(process.env.GITHUB_TOKEN,undefined);
 assert.equal(process.env.AI_EXPORT_STAGING_D1_WRITE_TOKEN,undefined);
 console.log(${JSON.stringify(JSON.stringify(response))});
 `,{mode:0o700});
  const run=spawnSync(process.execPath,["--import","data:text/javascript,"+encodeURIComponent(mock),script,"diagnose"],
   {env:{...diagnosticEnv,GITHUB_TOKEN:"synthetic-gh",PATH:bin},encoding:"utf8",timeout:10000});
  assert.equal(run.status,1);
  const result=JSON.parse(run.stdout.trim());
  assert.equal(result.status,"failed");
  assert.equal(result.stage,index===0?"worker_version_bw-compliance-os":"r2_empty_object_listing");
  assert.equal(result.reason,index===0?"http_error":"contract_violation");
  assert.equal(result.httpStatus,index===0?403:undefined);
  assert.equal(result.schemaWrites,0);
  assert.equal(result.receiptPersisted,false);
  assert.ok(!/secret value|private object/.test(run.stdout+run.stderr));
 }

});
test("workflow diagnostic authorization cannot select apply or recovery receipt upload steps",()=>{
 const workflow=readFileSync(new URL("../.github/workflows/ai-export-staging-schema-apply.yml",import.meta.url),"utf8");
 const protectedJob=workflow.slice(workflow.indexOf("  apply-isolated-staging:"));
 const steps=protectedJob.split(/\n      - name: /).slice(1);
 const diagnostic=steps.find(step=>step.includes("scripts/apply-ai-export-compatible-staging-schema.mjs diagnose"));
 assert.ok(diagnostic.includes("inputs.authorization == '"+DIAGNOSTIC_AUTHORIZATION+"' && inputs.recovery_acceptance == 'DO_NOT_RUN'"));
 assert.ok(!diagnostic.includes("upload-artifact"));
 for(const step of steps.filter(step=>step.includes("scripts/apply-ai-export-staging-schema.mjs")||step.includes("schema.mjs prepare")||step.includes("schema.mjs apply")||step.includes("upload-artifact"))){
  const condition=step.split("\n").find(line=>line.includes("if:"));
  assert.ok(condition&&condition.includes("inputs.authorization =="));
  assert.ok(!condition.includes(DIAGNOSTIC_AUTHORIZATION));
  assert.ok(!condition.includes("!="));
 }
 assert.ok(protectedJob.includes("environment: general-ai-private-staging"));
 assert.ok(protectedJob.includes("github.run_attempt == 1"));
 assert.ok(protectedJob.includes("github.actor == 'adinosassist-stack'"));
 assert.ok(workflow.includes("DIAGNOSE_AI_EXPORT_COMPATIBLE_STAGING_READ_ONLY)"));
});
test("compatible staging metadata reads use a distinct protected read-only secret, never shared provisioning credentials",()=>{
 const workflow=readFileSync(new URL("../.github/workflows/ai-export-staging-schema-apply.yml",import.meta.url),"utf8");
 const job=workflow.slice(workflow.indexOf("  apply-isolated-staging:"));
 const steps=job.split(/\n      - name: /).slice(1);
 const compatible=steps.filter(step=>/node scripts\/apply-ai-export-compatible-staging-schema\.mjs (diagnose|prepare|apply)\b/.test(step));
 assert.equal(compatible.length,3);
 for(const step of compatible){
  assert.ok(step.includes("DOCK_STAGING_METADATA_TOKEN: ${{ secrets.AI_EXPORT_COMPATIBLE_STAGING_METADATA_TOKEN }}"));
  assert.ok(step.includes("AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN: ${{ secrets.AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN }}"));
  assert.ok(step.includes("AI_EXPORT_STAGING_D1_READ_TOKEN: ${{ secrets.AI_EXPORT_STAGING_D1_READ_TOKEN }}"));
  assert.ok(step.includes("AI_EXPORT_STAGING_D1_WRITE_TOKEN: ${{ secrets.GENERAL_AI_STAGING_D1_QUALIFICATION_TOKEN }}"));
 }
 assert.ok(!workflow.includes("secrets.DOCK_STAGING_PROVISION_CLOUDFLARE_TOKEN"));
});
test("existing protected workflow keeps remote operations dispatch-only and uploads recovery before apply",()=>{
 const workflow=readFileSync(new URL("../.github/workflows/ai-export-staging-schema-apply.yml",import.meta.url),"utf8");
 const protectedJob=workflow.slice(workflow.indexOf("  apply-isolated-staging:"));
 assert.ok(protectedJob.includes("needs: offline"));
 assert.ok(protectedJob.includes("github.event_name == 'workflow_dispatch'"));
 assert.ok(protectedJob.includes("github.run_attempt == 1"));
 assert.ok(protectedJob.includes("environment: general-ai-private-staging"));
 assert.ok(workflow.includes("prevent_self_review==true"));
 assert.ok(workflow.includes("can_admins_bypass==false"));
 const prepare=protectedJob.indexOf("node scripts/apply-ai-export-compatible-staging-schema.mjs prepare");
 const upload=protectedJob.indexOf("id: compatible_recovery_upload");
 const apply=protectedJob.indexOf("node scripts/apply-ai-export-compatible-staging-schema.mjs apply");
 assert.ok(prepare>0&&prepare<upload&&upload<apply);
 assert.ok(protectedJob.slice(upload,apply).includes("if-no-files-found: error"));
 assert.ok(protectedJob.slice(upload,apply).includes("steps.compatible_recovery_upload.outcome == 'success'"));
 assert.ok(!workflow.slice(0,workflow.indexOf("  apply-isolated-staging:")).includes("secrets."));
});
