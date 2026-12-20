import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {ACCOUNT,DATABASE,BUCKET,LEGACY_DATABASE,CORE_DATABASE,AUTH_DATABASE,SCHEMA_SHA256,SCHEMA_PATH,
 SCHEMA_QUERY,BASELINES,profile,qualifyCompatibleSchema,schemaFingerprint} from "../scripts/ai-export-compatible-staging-profile.mjs";
import {AUTHORIZATION,RECOVERY,validateCompatibleDispatch,prepareCompatibleSchema,applyCompatibleSchema,verifyCompatibleIsolation} from "../scripts/apply-ai-export-compatible-staging-schema.mjs";
import {productionExportStorageReady,PRODUCTION_EXPORT_BUCKET,PRODUCTION_PDF_ORIGIN} from "../cloudflare/src/ai-export-production-draft-source.js";

const ddl=readFileSync(SCHEMA_PATH,"utf8");
const sha="a".repeat(40);
const env={GITHUB_REPOSITORY:"adinosassist-stack/botswana-compliance-platform",GITHUB_REF:"refs/heads/main",GITHUB_EVENT_NAME:"workflow_dispatch",
 GITHUB_ACTOR:"adinosassist-stack",GITHUB_TRIGGERING_ACTOR:"adinosassist-stack",GITHUB_RUN_ATTEMPT:"1",GITHUB_RUN_ID:"123",
 GITHUB_SHA:sha,EXPECTED_MAIN_SHA:sha,EXPECTED_DATABASE_ID:DATABASE,EXPECTED_SCHEMA_SHA256:SCHEMA_SHA256,
 AUTHORIZATION,RECOVERY_ACCEPTANCE:RECOVERY,AI_EXPORT_STAGING_D1_READ_TOKEN:"synthetic-read",AI_EXPORT_STAGING_D1_WRITE_TOKEN:"synthetic-write"};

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
    name==="bw-dock-private-ai-staging"?[d1("DB",AUTH_DATABASE),d1("AI_BUDGET_DB",AUTH_DATABASE),
     d1("AI_EXPORT_DB",LEGACY_DATABASE),r2("EXPORTS","bw-ai-exports-staging")]:[d1("DB",AUTH_DATABASE)];
   if(change.binding)bindings.push(change.binding);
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
