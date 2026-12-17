import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { candidateSha256, qualifyExportSchemaPlan, schemaPath } from "./qualify-ai-export-staging-schema-offline.mjs";

// Only the separately protected staging workflow may invoke the remote path.
export const ACCOUNT = "ddd23cab31928a4bb3d4998df9b26d1d";
export const DATABASE = "ee6ddc6b-9de7-43f5-97e8-39442f1d1135";
const REPO = "adinosassist-stack/botswana-compliance-platform";
const BASE = "https://api.cloudflare.com/client/v4/accounts/" + ACCOUNT + "/d1/database/" + DATABASE;
const OBJECTS = ["ai_document_export_jobs", "idx_ai_export_expiry", "idx_ai_export_tenant_actor"];
const inventorySQL = "SELECT name, type, sql FROM sqlite_schema WHERE substr(name,1,7) <> 'sqlite_' AND name <> '_cf_KV' ORDER BY name";
const exact = value => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);
export function validateInputs(env, ddl) {
  assert.equal(env.GITHUB_REPOSITORY, REPO);
  assert.equal(env.GITHUB_REF, "refs/heads/main");
  assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(env.GITHUB_ACTOR, "adinosassist-stack");
  assert.equal(env.GITHUB_TRIGGERING_ACTOR, "adinosassist-stack");
  assert.equal(env.GITHUB_RUN_ATTEMPT, "1");
  assert.ok(exact(env.GITHUB_SHA));
  assert.equal(env.EXPECTED_MAIN_SHA, env.GITHUB_SHA);
  assert.equal(env.EXPECTED_DATABASE_ID, DATABASE);
  assert.equal(env.AUTHORIZATION, "APPLY_AI_EXPORT_STAGING_SCHEMA_ONLY");
  assert.equal(env.RECOVERY_ACCEPTANCE, "ACCEPT_AI_EXPORT_STAGING_TIME_TRAVEL_RECOVERY");
  const plan = qualifyExportSchemaPlan({accountId: ACCOUNT, databaseId: DATABASE, ddl, expectedSha256:env.EXPECTED_SCHEMA_SHA256});
  assert.equal(plan.approvedToApply,false); // offline evidence alone never authorizes execution
  return plan;
}
async function cf(path, token, sql) {
  assert.ok(typeof token === "string" && token.length > 0, "missing dedicated staging credential");
  const res = await fetch(BASE+path,{method:sql===undefined?"GET":"POST",
    headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
    ...(sql===undefined?{}:{body:JSON.stringify({sql})}),redirect:"error",signal:AbortSignal.timeout(30000)});
  assert.ok(res.ok,"staging D1 request failed: HTTP "+res.status);
  const data=await res.json();assert.equal(data.success,true,"staging D1 unsuccessful");
  if(sql!==undefined)assert.ok(Array.isArray(data.result)&&data.result.length&&data.result.every(x=>x.success===true));
  return data.result;
}
function rows(result) {
  assert.ok(Array.isArray(result)&&result.length===1&&Array.isArray(result[0].results),"unexpected query response");
  return result[0].results;
}
function checkIdentity(db){assert.equal(db.uuid,DATABASE);assert.equal(db.name,"bw-ai-exports-staging");}
function normalize(sql){return String(sql).replace(/\bIF NOT EXISTS\s+/gi,"").replace(/;\s*$/,"").replace(/\s+/g," ").trim();}
export async function applyIsolatedExportSchema({env,ddl,request=cf,verifyMain,recordRecovery}) {
  const plan=validateInputs(env,ddl);
  assert.equal(typeof verifyMain,"function");assert.equal(typeof recordRecovery,"function");
  const read=env.AI_EXPORT_STAGING_D1_READ_TOKEN,write=env.AI_EXPORT_STAGING_D1_WRITE_TOKEN;
  assert.ok(read&&write&&read!==write,"separate dedicated staging read/write credentials required");
  await verifyMain();
  checkIdentity(await request("",read));
  checkIdentity(await request("",write));
  assert.deepEqual(rows(await request("/query",read,inventorySQL)),[],"staging target must be empty");
  const recovery=await request("/time_travel/bookmark",read);
  assert.ok(typeof recovery.bookmark==="string"&&recovery.bookmark.length>0,"missing recovery bookmark");
  // Persist before any mutation. Failure to record means no apply.
  await recordRecovery({databaseId:DATABASE,sourceSha:env.GITHUB_SHA,schemaSha256:plan.sha256,bookmark:recovery.bookmark,production:false});
  await verifyMain();
  assert.deepEqual(rows(await request("/query",read,inventorySQL)),[],"staging target changed");
  // One bounded request. Do not retry ambiguous or partial writes; use the recorded bookmark under separate recovery approval.
  await request("/query",write,ddl);
  const after=rows(await request("/query",read,inventorySQL));
  assert.deepEqual(after.map(r=>r.name),OBJECTS);
  const statements=ddl.replace(/^\s*--[^\n]*$/gm,"").trim().split(";").map(s=>s.trim()).filter(Boolean);
  const expected=new Map(statements.map(s=>{const m=s.match(/^CREATE (TABLE|INDEX) IF NOT EXISTS (\w+)/i);assert.ok(m);return [m[2],{type:m[1].toLowerCase(),sql:normalize(s)}]}));
  for(const row of after)assert.deepEqual({type:row.type,sql:normalize(row.sql)},expected.get(row.name));
  assert.deepEqual(rows(await request("/query",read,"SELECT COUNT(*) AS n FROM ai_document_export_jobs")),[{n:0}]);
  assert.deepEqual(rows(await request("/query",read,"PRAGMA quick_check")),[{quick_check:"ok"}]);
  return {stagingOnly:true,databaseId:DATABASE,schemaSha256:plan.sha256,objects:OBJECTS,rows:0,productionReady:false};
}
async function verifyMain(env){
  const res=await fetch("https://api.github.com/repos/"+REPO+"/branches/main",{headers:{Authorization:"Bearer "+env.GITHUB_TOKEN,Accept:"application/vnd.github+json"},redirect:"error",signal:AbortSignal.timeout(15000)});
  assert.ok(res.ok,"current main verification failed");
  assert.equal((await res.json()).commit.sha,env.GITHUB_SHA,"main advanced");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const env=process.env;
  try{
    const ddl=readFileSync(schemaPath,"utf8");
    const result=await applyIsolatedExportSchema({env,ddl,verifyMain:()=>verifyMain(env),recordRecovery:async receipt=>{
      assert.ok(env.RUNNER_TEMP&&env.GITHUB_STEP_SUMMARY,"runner receipt paths missing");
      writeFileSync(env.RUNNER_TEMP+"/ai-export-staging-recovery.json",JSON.stringify(receipt,null,2)+"\n",{flag:"wx",mode:0o600});
      writeFileSync(env.GITHUB_STEP_SUMMARY,"Isolated AI export recovery receipt recorded for "+DATABASE+"; preserve artifact before any recovery.\n",{flag:"a"});
    }});
    console.log(JSON.stringify(result));
  }catch{
    console.error("AI export staging schema apply held or failed; inspect recovery receipt and live isolated schema before any further action. No automatic retry.");
    process.exitCode=1;
  }
}
