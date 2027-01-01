import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {DATABASE as compatibleDatabase,BUCKET as compatibleBucket} from "../scripts/ai-export-compatible-staging-profile.mjs";
import {createDocumentWindowStorage,runDocumentWindowLifecycle,selectDocumentWindowTester,createDocumentWindowControlClient,openDocumentWindowStorage,createRelease747DirectStorage} from "../scripts/run-dock-document-browser-window.mjs";
const tenant="dock-fixture-"+"a".repeat(32)+"-tenant",actor=tenant.replace(/-tenant$/,"-user");
const database="ee6ddc6b-9de7-43f5-97e8-39442f1d1135",bucketName="bw-ai-exports-staging";
const key="ai-exports/"+tenant+"/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
function lifecycle({fail,partial=false}={}){
 let now=1000,deadline=301000,sessions=0;const calls=[];
 const f=(label,fn=()=>{})=>async(...args)=>{calls.push(label);if(fail===label)throw Error(label);return fn(...args)};
 const storage={verifyEmpty:f("empty"),evidence:f("evidence",()=>({drafts:partial?1:2,linkedRevisions:partial?0:1})),cleanup:f("clean-export")};
 const control=async(action)=>{
  calls.push(action);if(fail===action&&action!=="create")throw Error(action);
  if(action==="create"){sessions=1;if(fail==="create")throw Error("ambiguous");return {ok:true}}
  if(action==="status")return {sessions,budgets:1,tenants:1,users:1,reservations:now<deadline?0:2,knownUsage:2};
  if(action==="revoke"){sessions=0;return {ok:true}}
  if(action==="cleanup"){assert.equal(sessions,0);return {ok:true}}
 };
 const options={deadline,now:()=>now,wait:async ms=>{calls.push("wait");now+=ms},storage,control,
  assertMain:f("main"),activate:f("activate",()=>({workspace:"w",backend:"b"})),verifyActive:f("verify-active"),
  restore:async roles=>{const name=roles.length===1?"backend":"workspace";calls.push(name);if(fail===name)throw Error(name)},
  verifyRestored:f("verify-restored"),verifyAuthCleanup:f("verify-auth"),report:()=>{}};
 return {calls,options};
}
test("normal timed window revokes first, restores backend, drains, cleans scoped rows, restores workspace and independently verifies",async()=>{
 const {calls,options}=lifecycle();
 const result=await runDocumentWindowLifecycle(options);
 assert.equal(result.ok,true);assert.equal(result.physicalBrowserDownload,"operator_confirmation_required");
 assert.deepEqual(calls,["empty","main","activate","verify-active","main","create","status","wait","status","evidence","revoke","status","backend","wait","clean-export","cleanup","workspace","verify-restored","wait","empty","verify-auth"]);
});
test("ambiguous create and incomplete browser work still revoke and clean before rollback confirmation",async()=>{
 for(const param of [{fail:"create"},{partial:true}]){
  const {calls,options}=lifecycle(param);
  await assert.rejects(runDocumentWindowLifecycle(options),/ambiguous|browser_actions_incomplete/);
  for(const step of ["revoke","backend","clean-export","cleanup","workspace","verify-restored","verify-auth"])assert.ok(calls.includes(step),step);
 }
});
test("failed revocation/backend rollback cannot delete accounting, but workspace restoration is always attempted",async()=>{
 for(const fail of ["revoke","backend"]){
  const {calls,options}=lifecycle({fail});
  await assert.rejects(runDocumentWindowLifecycle(options),/document_window_recovery_required/);
  assert.equal(calls.includes("cleanup"),false);assert.equal(calls.includes("clean-export"),false);
  assert.ok(calls.includes("workspace"));assert.ok(calls.includes("verify-restored"));
 }
});
test("partial activation still attempts both rollbacks; a failed cleanup cannot be reported as success",async()=>{
 for(const fail of ["activate","clean-export","cleanup"]){
  const {calls,options}=lifecycle({fail});
  await assert.rejects(runDocumentWindowLifecycle(options));
  assert.ok(calls.includes("backend"));assert.ok(calls.includes("workspace"));assert.ok(calls.includes("verify-restored"));
 }
});
function storageFixture(profile="legacy"){
 const sql=new DatabaseSync(":memory:");
 const compatible=profile==="compatible";
 const schema=compatible?["ai-export-production-schema-candidate.sql"]:["ai-export-d1-schema-candidate.sql","ai-export-staging-draft-schema-candidate.sql"];
 for(const name of schema)sql.exec(readFileSync(new URL("../docs/"+name,import.meta.url),"utf8"));
 const objects=new Set();
 const readApi=async(method,path,body)=>{
  const expected=compatible?compatibleDatabase:database;
  assert.ok(path.endsWith("/d1/database/"+expected+(method==="POST"?"/query":"")));
  if(method==="GET")return {result:{uuid:expected,name:compatible?compatibleBucket:bucketName}};
  return {result:[{success:true,results:sql.prepare(body.sql).all(...body.params)}]};
 };
 const storageApi=async(method,path)=>{
  assert.ok(path.includes("/r2/buckets/"+(compatible?compatibleBucket:bucketName)+"/"));
  if(path.includes("/domains/managed"))return {result:{enabled:false}};
  if(path.includes("/domains/custom"))return {result:{domains:[]}};
  assert.equal(compatible,false,"the compatible profile must use R2 binding inventory");
  const prefix=new URL("https://example.invalid"+path).searchParams.get("prefix")??"";
  return {result:[...objects].filter(k=>k.startsWith(prefix)).map(key=>({key}))};
 };
 const db={prepare(query){return {bind(...params){return {run:async()=>({success:true,meta:sql.prepare(query).run(...params)})}}}}};
 const bucket={delete:async key=>objects.delete(key),list:async({prefix=""}={})=>({objects:[...objects].filter(key=>key.startsWith(prefix)).map(key=>({key})),truncated:false})};
 const storage=createDocumentWindowStorage({readApi,storageApi,db,bucket,tenant,actor,profile});
 return {sql,objects,storage,readApi,storageApi,db,bucket};
}
test("independent inventory verifies same conversation revision, removes scoped draft/job/object and leaves unrelated data untouched",async()=>{
 const {sql,objects,storage}=storageFixture();
 try{
  await storage.verifyEmpty();
  const insert=sql.prepare("INSERT INTO ai_document_drafts_staging VALUES(?,?,?,?,?,'{}',1,2)");
  insert.run(tenant,actor,"conv","initial",null);insert.run(tenant,actor,"conv","revised","initial");
  assert.deepEqual(await storage.evidence(),{drafts:2,linkedRevisions:1});
  sql.prepare("INSERT INTO ai_document_export_jobs VALUES(?,?,?,?,?,?,'pdf','proposal','completed',?,1,2)").run("job",tenant,actor,"conv","revised","hash",key);
  objects.add(key);objects.add("unrelated-object");
  insert.run("other","other","conv","initial",null);
  await assert.rejects(storage.cleanup(),/inventory_not_empty/);
  assert.deepEqual([...objects],["unrelated-object"]);assert.equal(sql.prepare("SELECT tenant_id FROM ai_document_drafts_staging").get().tenant_id,"other");
  assert.equal(sql.prepare("SELECT count(*) AS n FROM ai_document_export_jobs").get().n,0);
 }finally{sql.close()}
});
test("unexpected scoped R2 key is not deleted and cleanup fails closed",async()=>{
 const {sql,objects,storage}=storageFixture();
 try{objects.add("ai-exports/"+tenant+"/unexpected");await assert.rejects(storage.cleanup(),/scope_conflict/);assert.equal(objects.size,1)}finally{sql.close()}
});

test("compatible storage verifies exact schema, revisions and quota cleanup while preserving unrelated data",async()=>{
 const {sql,objects,storage}=storageFixture("compatible");
 try{
  await storage.verifyEmpty();
  const drafts=sql.prepare("INSERT INTO ai_document_drafts VALUES(?,?,?,?,?,'{}',1,2)");
  drafts.run(tenant,actor,"conv","initial",null);
  drafts.run(tenant,actor,"conv","revised","initial");
  assert.deepEqual(await storage.evidence(),{drafts:2,linkedRevisions:1});
  sql.prepare("INSERT INTO ai_document_export_jobs VALUES(?,?,?,?,?,?,'pdf','proposal','completed',?,1,2)").run("job",tenant,actor,"conv","revised","hash",key);
  const quota=sql.prepare("INSERT INTO ai_document_export_quota VALUES(?,?,0,1)");
  quota.run(tenant,actor);
  quota.run("other","other");
  sql.prepare("INSERT INTO ai_document_erasure_fences VALUES('other',1)").run();
  objects.add(key);
  objects.add("unrelated-object");
  await assert.rejects(storage.cleanup(),/inventory_not_empty/);
  assert.deepEqual([...objects],["unrelated-object"]);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM ai_document_drafts").get().n,0);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM ai_document_export_jobs").get().n,0);
  assert.equal(sql.prepare("SELECT tenant_id FROM ai_document_export_quota").get().tenant_id,"other");
  assert.equal(sql.prepare("SELECT tenant_id FROM ai_document_erasure_fences").get().tenant_id,"other");
 }finally{sql.close()}
});
test("compatible cleanup refuses schema drift and incomplete object inventory before deleting anything",async()=>{
 const {sql,objects,storage,bucket}=storageFixture("compatible");
 try{
  objects.add(key);
  sql.prepare("INSERT INTO ai_document_export_quota VALUES(?,?,0,1)").run(tenant,actor);
  sql.exec("CREATE TABLE unexpected(value)");
  await assert.rejects(storage.cleanup(),/export_schema_identity/);
  sql.exec("DROP TABLE unexpected");
  bucket.list=async()=>({objects:[{key}],truncated:true,cursor:"next"});
  await assert.rejects(storage.cleanup(),/export_object_inventory_unverified/);
  assert.deepEqual([...objects],[key]);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM ai_document_export_quota").get().n,1);
 }finally{sql.close()}
});

test("exactly one explicit tester is selected from the full verified allowlist, without changing its order or membership",()=>{
 const emails=["z-owner@example.test","a-reviewer@example.test"];
 assert.equal(selectDocumentWindowTester(emails,"2"),"z-owner@example.test");
 assert.equal(selectDocumentWindowTester(emails,"1"),"a-reviewer@example.test");
 assert.deepEqual(emails,["z-owner@example.test","a-reviewer@example.test"]);
 for(const slot of [undefined,"","none","0","3","01","1,2",2])assert.throws(()=>selectDocumentWindowTester(emails,slot),/document_window_tester_slot_invalid/);
 assert.throws(()=>selectDocumentWindowTester(["a@example.test","a@example.test"],"1"),/document_window_tester_allowlist_invalid/);
});

test("control diagnostics retain exact action, safe HTTP status and Ray ID without echoing credentials, response body or attacker-controlled markers",async()=>{
 const events=[],serviceAuth={clientId:"test-service-id",clientSecret:"test-service-secret"},controlToken="a".repeat(64);
 const control=createDocumentWindowControlClient({serviceAuth,controlToken,report:e=>events.push(e),fetchImpl:async(url,options)=>{
  assert.equal(url,"https://dock-staging.thebedesk.com/dock-staging/document-window-control");
  assert.equal(options.headers["CF-Access-Client-Secret"],serviceAuth.clientSecret);
  assert.equal(options.headers["x-dock-rehearsal-control"],controlToken);
  return new Response("private diagnostic text",{status:404,headers:{"cf-ray":"a6c4ca8c3895a60c-WAW","x-dock-document-window-result":"untrusted arbitrary content"}});
 }});
 await assert.rejects(control("create"),/document_window_control_create_http_404/);
 assert.deepEqual(events,[{phase:"document_window_control_response",action:"create",status:404,rayId:"a6c4ca8c3895a60c-WAW",outcome:"unmarked"}]);
 assert.doesNotMatch(JSON.stringify(events),/test-service|private diagnostic|untrusted|[a-f0-9]{64}/);
 await assert.rejects(control("unexpected"),/document_window_control_action_invalid/);
});

test("primary control failure remains observable when revocation also fails and rollbacks still run",async()=>{
 const {calls,options}=lifecycle({fail:"create"});
 const events=[],control=options.control;
 options.report=event=>events.push(event);
 options.control=async action=>{
  if(action==="revoke"){calls.push(action);throw Error("private recovery error")}
  return control(action);
 };
 await assert.rejects(runDocumentWindowLifecycle(options),/document_window_recovery_required:revoke/);
 assert.deepEqual(events,[
  {phase:"document_window_primary_failure",stage:"fixture_create"},
  {phase:"document_window_recovery_step_failed",step:"revoke"}
 ]);
 for(const step of ["backend","workspace","verify-restored","verify-auth"])assert.ok(calls.includes(step),step);
 assert.equal(calls.includes("clean-export"),false);
 assert.equal(calls.includes("cleanup"),false);
});

test("remote proxy failure logs only fixed diagnostic fields, stops after one attempt and throws a sanitized error",async()=>{
 const events=[];let attempts=0;
 const secret="synthetic-secret-never-log";
 const error=Object.assign(Error(secret,{cause:{response:{status:403,body:secret},code:10000}}),{stack:secret,headers:{authorization:secret}});
 await assert.rejects(openDocumentWindowStorage(async()=>{attempts++;throw error},event=>events.push(event)),err=>{
  assert.equal(err.message,"document_window_remote_proxy_failed");
  assert.equal(err.cause,undefined);return true;
 });
 assert.equal(attempts,1);
 assert.deepEqual(events,[{phase:"document_window_remote_proxy_failed",category:"http_denied",status:403,apiCode:10000}]);
 assert.doesNotMatch(JSON.stringify(events),/synthetic-secret/);
});
test("remote proxy diagnostics classify bounded structured errors without trusting raw messages",async()=>{
 for(const [error,expected] of [
  [{statusCode:429},{category:"http_rate_limited",status:429}],
  [{response:{status:503}},{category:"http_upstream",status:503}],
  [{code:"ETIMEDOUT"},{category:"transport",transportCode:"ETIMEDOUT"}],
  [{cause:{code:"ECONNRESET"}},{category:"transport",transportCode:"ECONNRESET"}],
  [{code:10000},{category:"api_error",apiCode:10000}],
  [Object.assign(Error("status 401 token secret"),{status:"401",code:"private-data"}),{category:"unclassified"}],
  [{status:999,code:987654321},{category:"unclassified"}],
  [null,{category:"unclassified"}]
 ]){
  const events=[];
  await assert.rejects(openDocumentWindowStorage(async()=>{throw error},event=>events.push(event)),/document_window_remote_proxy_failed/);
  assert.deepEqual(events,[{phase:"document_window_remote_proxy_failed",...expected}]);
 }
 const cyclic={};cyclic.cause=cyclic;
 await assert.rejects(openDocumentWindowStorage(async()=>{throw cyclic},event=>assert.equal(event.category,"unclassified")),/document_window_remote_proxy_failed/);
});
test("successful remote proxy opening preserves the existing binding object without extra calls or diagnostic output",async()=>{
 const proxy={env:{AI_EXPORT_DB:{},EXPORTS:{}},dispose:async()=>{}};
 let attempts=0;
 assert.equal(await openDocumentWindowStorage(async()=>{attempts++;return proxy},()=>assert.fail("unexpected failure evidence")),proxy);
 assert.equal(attempts,1);
});

function directFixture({status="active",changes=0,truncated=false,deleteStatus=204}={}){
 const calls=[],objects=new Set(),token="synthetic-test-token";
 let credentials;
 const writeApi=async(method,path,body)=>{
  calls.push({method,path,body});
  if(method==="GET")return {result:{status,id:"b".repeat(32)}};
  assert.equal(method,"POST");
  return {result:[{success:true,meta:{changes}}]};
 };
 const makeS3=async creds=>{
  credentials=creds;
  return {list:async input=>{
   calls.push({list:input});
   const Contents=[...objects].filter(key=>!input.Prefix||key.startsWith(input.Prefix)).map(Key=>({Key}));
   return {Contents,KeyCount:Contents.length,IsTruncated:truncated,...(truncated?{NextContinuationToken:"next"}:{})};
  },delete:async input=>{
   calls.push({delete:input});objects.delete(input.Key);
   return {$metadata:{httpStatusCode:deleteStatus}};
  },dispose:()=>calls.push("dispose")};
 };
 return {calls,objects,getCredentials:()=>credentials,options:{writeApi,token,tenant,actor,makeS3}};
}
test("Release 747 direct storage uses exact compatible endpoints, derived credentials and scoped no-op qualification",async()=>{
 const f=directFixture();
 const proxy=await createRelease747DirectStorage(f.options);
 assert.deepEqual(f.getCredentials(),{accessKeyId:"b".repeat(32),secretAccessKey:""+(await import("node:crypto")).createHash("sha256").update(f.options.token).digest("hex")});
 assert.deepEqual(await proxy.env.EXPORTS.list({limit:100}),{objects:[],truncated:false});
 await proxy.qualifyWrites();
 assert.equal(f.calls.filter(c=>c.method==="POST").length,3);
 for(const c of f.calls.filter(c=>c.method==="POST")){
  assert.ok(c.path.endsWith("/d1/database/"+compatibleDatabase+"/query"));
  assert.deepEqual(c.body.params,[tenant,actor]);
  assert.match(c.body.sql,/^DELETE FROM ai_document_(export_jobs|export_quota|drafts) WHERE tenant_id=\? AND actor_id=\?$/);
 }
 const probe=f.calls.find(c=>c.delete).delete;
 assert.equal(probe.Bucket,compatibleBucket);assert.match(probe.Key,new RegExp("^ai-exports/"+tenant+"/[a-f0-9-]{36}$"));
 assert.equal(f.objects.size,0);
 proxy.dispose();assert.equal(f.calls.at(-1),"dispose");
});
test("direct adapter refuses invalid token, cross-scope queries or keys, incomplete listings and unsuccessful cleanup",async()=>{
 const invalid=directFixture({status:"expired"});
 await assert.rejects(createRelease747DirectStorage(invalid.options),/export_direct_token_unverified/);
 assert.equal(invalid.getCredentials(),undefined);
 const f=directFixture(),p=await createRelease747DirectStorage(f.options),{AI_EXPORT_DB:db,EXPORTS:bucket}=p.env;
 const before=f.calls.length;
 assert.throws(()=>db.prepare("DELETE FROM ai_document_drafts"),/export_direct_sql_scope/);
 assert.throws(()=>db.prepare("DELETE FROM ai_document_drafts WHERE tenant_id=? AND actor_id=?").bind("other",actor),/export_cleanup_scope/);
 await assert.rejects(bucket.delete("other/key"),/export_object_scope_conflict/);
 await assert.rejects(bucket.list({limit:100,prefix:"other"}),/export_direct_list_scope/);
 assert.equal(f.calls.length,before);
 const incomplete=directFixture({truncated:true});
 await assert.rejects((await createRelease747DirectStorage(incomplete.options)).env.EXPORTS.list({limit:100}),/export_object_inventory_unverified/);
 const nonempty=directFixture({changes:1});
 await assert.rejects((await createRelease747DirectStorage(nonempty.options)).qualifyWrites(),/export_direct_nonempty_qualification/);
 assert.equal(nonempty.calls.some(c=>c.delete),false);
 const denied=directFixture({deleteStatus:403});
 await assert.rejects((await createRelease747DirectStorage(denied.options)).qualifyWrites(),/export_direct_object_delete_unverified/);
});
test("direct write qualification occurs after empty verification and main assertion and fails closed before activation",async()=>{
 const {calls,options}=lifecycle();
 const events=[];options.report=e=>events.push(e);
 options.qualifyStorageWrites=async()=>{calls.push("qualify");throw Error("write denial")};
 await assert.rejects(runDocumentWindowLifecycle(options),/write denial/);
 assert.deepEqual(calls.slice(0,3),["empty","main","qualify"]);
 assert.equal(calls.includes("activate"),false);
 assert.equal(calls.includes("create"),false);
 assert.ok(calls.includes("verify-restored"));
 assert.deepEqual(events,[{phase:"document_window_primary_failure",stage:"storage_write_qualification"}]);
});
test("successful direct write qualification rechecks inventory and main before activation",async()=>{
 const {calls,options}=lifecycle();const events=[];
 options.report=e=>events.push(e);options.qualifyStorageWrites=async()=>{calls.push("qualify")};
 const result=await runDocumentWindowLifecycle(options);
 assert.equal(result.ok,true);
 assert.deepEqual(calls.slice(0,6),["empty","main","qualify","empty","main","activate"]);
 assert.ok(events.some(e=>e.phase==="document_window_direct_storage_qualified"));
});
