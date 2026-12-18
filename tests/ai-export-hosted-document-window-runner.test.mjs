import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {createDocumentWindowStorage,runDocumentWindowLifecycle,selectDocumentWindowTester} from "../scripts/run-dock-document-browser-window.mjs";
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
function storageFixture(){
 const sql=new DatabaseSync(":memory:");
 for(const name of ["ai-export-d1-schema-candidate.sql","ai-export-staging-draft-schema-candidate.sql"])sql.exec(readFileSync(new URL("../docs/"+name,import.meta.url),"utf8"));
 const objects=new Set();
 const readApi=async(method,path,body)=>{
  if(method==="GET")return {result:{uuid:database,name:bucketName}};
  return {result:[{success:true,results:sql.prepare(body.sql).all(...body.params)}]};
 };
 const storageApi=async(method,path)=>{
  if(path.includes("/domains/managed"))return {result:{enabled:false}};
  if(path.includes("/domains/custom"))return {result:{domains:[]}};
  const prefix=new URL("https://example.invalid"+path).searchParams.get("prefix")??"";
  return {result:[...objects].filter(k=>k.startsWith(prefix)).map(key=>({key}))};
 };
 const db={prepare(query){return {bind(...params){return {run:async()=>({success:true,meta:sql.prepare(query).run(...params)})}}}}};
 const bucket={delete:async key=>objects.delete(key)};
 const storage=createDocumentWindowStorage({readApi,storageApi,db,bucket,tenant,actor});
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

test("exactly one explicit tester is selected from the full verified allowlist, without changing its order or membership",()=>{
 const emails=["z-owner@example.test","a-reviewer@example.test"];
 assert.equal(selectDocumentWindowTester(emails,"2"),"z-owner@example.test");
 assert.equal(selectDocumentWindowTester(emails,"1"),"a-reviewer@example.test");
 assert.deepEqual(emails,["z-owner@example.test","a-reviewer@example.test"]);
 for(const slot of [undefined,"","none","0","3","01","1,2",2])assert.throws(()=>selectDocumentWindowTester(emails,slot),/document_window_tester_slot_invalid/);
 assert.throws(()=>selectDocumentWindowTester(["a@example.test","a@example.test"],"1"),/document_window_tester_allowlist_invalid/);
});
