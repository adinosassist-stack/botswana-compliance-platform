import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { DATABASE, validateInputs, applyIsolatedExportSchema, DRAFT_AUTH, draftSchemaPath } from "../scripts/apply-ai-export-staging-schema.mjs";
import { schemaPath, candidateSha256 } from "../scripts/qualify-ai-export-staging-schema-offline.mjs";
const ddl=readFileSync(schemaPath,"utf8"), sha="a".repeat(40);
const env={GITHUB_REPOSITORY:"adinosassist-stack/botswana-compliance-platform",GITHUB_REF:"refs/heads/main",GITHUB_EVENT_NAME:"workflow_dispatch",GITHUB_ACTOR:"adinosassist-stack",GITHUB_TRIGGERING_ACTOR:"adinosassist-stack",GITHUB_RUN_ATTEMPT:"1",GITHUB_SHA:sha,EXPECTED_MAIN_SHA:sha,EXPECTED_DATABASE_ID:DATABASE,EXPECTED_SCHEMA_SHA256:candidateSha256(ddl),AUTHORIZATION:"APPLY_AI_EXPORT_STAGING_SCHEMA_ONLY",RECOVERY_ACCEPTANCE:"ACCEPT_AI_EXPORT_STAGING_TIME_TRAVEL_RECOVERY",AI_EXPORT_STAGING_D1_READ_TOKEN:"synthetic-read",AI_EXPORT_STAGING_D1_WRITE_TOKEN:"synthetic-write"};
test("only exact staging target, reviewed digest, owner first-attempt main dispatch and separate recovery authorization qualify",()=>{
 assert.equal(validateInputs(env,ddl).approvedToApply,false);
 for(const change of [{EXPECTED_DATABASE_ID:"8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce"},{EXPECTED_SCHEMA_SHA256:"0".repeat(64)},{EXPECTED_MAIN_SHA:"b".repeat(40)},{GITHUB_REF:"refs/heads/other"},{GITHUB_RUN_ATTEMPT:"2"},{GITHUB_ACTOR:"other"},{GITHUB_TRIGGERING_ACTOR:"other"},{AUTHORIZATION:"DO_NOT_RUN"},{RECOVERY_ACCEPTANCE:"DO_NOT_RUN"}])assert.throws(()=>validateInputs({...env,...change},ddl));
});
function fixture({occupied=false,changed=false,badIdentity=false,badAfter=false,missingBookmark=false,writeError=false}={}){
 const calls=[];let wrote=false,recorded=false,reads=0;
 const objects=ddl.replace(/^\s*--[^\n]*$/gm,"").trim().split(";").map(s=>s.trim()).filter(Boolean).map(sql=>{const m=sql.match(/^CREATE (TABLE|INDEX) IF NOT EXISTS (\w+)/i);return {name:m[2],type:m[1].toLowerCase(),sql:sql.replace(/IF NOT EXISTS /i,"")}}).sort((a,b)=>a.name.localeCompare(b.name));
 const wrap=results=>[{success:true,results}];
 const request=async(path,token,sql)=>{
  calls.push({path,token,sql});
  if(path==="")return {uuid:badIdentity?"other":DATABASE,name:"bw-ai-exports-staging"};
  if(path==="/time_travel/bookmark")return missingBookmark?{}:{bookmark:"synthetic-bookmark"};
  if(sql===ddl){assert.ok(recorded);assert.equal(token,"synthetic-write");if(writeError)throw Error("ambiguous");wrote=true;return [{success:true,results:[]}];}
  assert.equal(token,"synthetic-read");
  if(sql.startsWith("SELECT name, type, sql")){reads++;return wrap(wrote?(badAfter?[]:objects):occupied||(changed&&reads>1)?[{name:"unexpected"}]:[]);}
  if(sql.startsWith("SELECT COUNT"))return wrap([{n:0}]);
  if(sql==="PRAGMA quick_check")return wrap([{quick_check:"ok"}]);
  throw Error("unexpected request");
 };
 return {calls,request,verifyMain:async()=>{calls.push({main:true})},recordRecovery:async receipt=>{assert.equal(receipt.databaseId,DATABASE);assert.equal(receipt.production,false);recorded=true;calls.push({receipt:true})}};
}
test("one staged write only after identity, empty inventory, recovery receipt and current main",async()=>{
 const f=fixture();const result=await applyIsolatedExportSchema({env,ddl,...f});
 assert.equal(result.productionReady,false);assert.equal(result.rows,0);
 assert.equal(f.calls.filter(c=>c.sql===ddl).length,1);
 assert.ok(f.calls.findIndex(c=>c.receipt)<f.calls.findIndex(c=>c.sql===ddl));
});
test("refuses occupied or changed target, wrong identity, missing recovery, stale main or shared tokens before writing",async()=>{
 for(const options of [{occupied:true},{changed:true},{badIdentity:true},{missingBookmark:true}]){
  const f=fixture(options);await assert.rejects(()=>applyIsolatedExportSchema({env,ddl,...f}));assert.equal(f.calls.filter(c=>c.sql===ddl).length,0);
 }
 for(const overrides of [{verifyMain:async()=>{throw Error("stale")}},{recordRecovery:async()=>{throw Error("receipt failed")}},{env:{...env,AI_EXPORT_STAGING_D1_WRITE_TOKEN:env.AI_EXPORT_STAGING_D1_READ_TOKEN}}]){
  const f=fixture();await assert.rejects(()=>applyIsolatedExportSchema({env,ddl,...f,...overrides}));assert.equal(f.calls.filter(c=>c.sql===ddl).length,0);
 }
});
test("ambiguous mutation or postapply drift fails without retry",async()=>{
 for(const options of [{writeError:true},{badAfter:true}]){
  const f=fixture(options);await assert.rejects(()=>applyIsolatedExportSchema({env,ddl,...f}));assert.equal(f.calls.filter(c=>c.sql===ddl).length,1);
 }
});

test("additive draft schema preserves the exact existing empty export baseline and rejects drift",async()=>{
 const draftDdl=readFileSync(draftSchemaPath,"utf8");
 const draftEnv={...env,AUTHORIZATION:DRAFT_AUTH,EXPECTED_SCHEMA_SHA256:candidateSha256(draftDdl)};
 const entries=sql=>sql.replace(/^\s*--[^\n]*$/gm,"").trim().split(";").map(s=>s.trim()).filter(Boolean).map(sql=>{
  const m=sql.match(/^CREATE (TABLE|INDEX) IF NOT EXISTS (\w+)/i);
  return {name:m[2],type:m[1].toLowerCase(),sql:sql.replace(/IF NOT EXISTS /i,"")};
 }).sort((a,b)=>a.name.localeCompare(b.name));
 const base=entries(ddl),after=entries(ddl+"\n"+draftDdl);
 for(const drift of [false,true]){
  let writes=0,recorded=false;
  const request=async(path,token,sql)=>{
   if(path==="")return {uuid:DATABASE,name:"bw-ai-exports-staging"};
   if(path==="/time_travel/bookmark")return {bookmark:"synthetic-bookmark"};
   if(sql===draftDdl){assert.ok(recorded);assert.equal(token,"synthetic-write");writes++;return [{success:true,results:[]}];}
   const wrap=results=>[{success:true,results}];
   if(sql.startsWith("SELECT name, type, sql"))return wrap(writes?after:drift?[...base,{name:"unexpected",type:"table",sql:"CREATE TABLE unexpected(x)"}]:base);
   if(sql.startsWith("SELECT COUNT"))return wrap([{n:0}]);
   if(sql==="PRAGMA quick_check")return wrap([{quick_check:"ok"}]);
   throw Error("unexpected request");
  };
  const input={env:draftEnv,ddl:draftDdl,request,verifyMain:async()=>{},recordRecovery:async()=>{recorded=true}};
  if(drift){await assert.rejects(()=>applyIsolatedExportSchema(input));assert.equal(writes,0);}
  else {const result=await applyIsolatedExportSchema(input);assert.equal(writes,1);assert.equal(result.objects.length,5);assert.equal(result.productionReady,false);}
 }
 assert.throws(()=>validateInputs({...draftEnv,EXPECTED_SCHEMA_SHA256:candidateSha256(ddl)},ddl));
});
