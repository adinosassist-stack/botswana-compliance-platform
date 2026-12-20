/** Future protected schema-only action on the newly provisioned empty staging store.
 * PR/offline tests import this file with synthetic collaborators; no live API
 * is called unless the existing protected workflow dispatches explicit modes.
 */
import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {ACCOUNT,DATABASE,BUCKET,BASELINES,CORE_DATABASE,LEGACY_DATABASE,AUTH_DATABASE,SCHEMA_SHA256,SCHEMA_PATH,SCHEMA_QUERY,TABLES,
 qualifyCompatibleSchema,schemaFingerprint} from "./ai-export-compatible-staging-profile.mjs";
export const AUTHORIZATION="APPLY_AI_EXPORT_COMPATIBLE_STAGING_SCHEMA_ONLY";
export const RECOVERY="ACCEPT_AI_EXPORT_COMPATIBLE_STAGING_TIME_TRAVEL_RECOVERY";
const REPO="adinosassist-stack/botswana-compliance-platform";
const CF="https://api.cloudflare.com/client/v4/accounts/"+ACCOUNT;
const D1="/d1/database/"+DATABASE;
const R2="/r2/buckets/"+BUCKET;
const sha=/^[a-f0-9]{40}$/;
const noRows=schemaFingerprint([]);
export function validateCompatibleDispatch(env,ddl){
 assert.equal(env.GITHUB_REPOSITORY,REPO);
 assert.equal(env.GITHUB_REF,"refs/heads/main");
 assert.equal(env.GITHUB_EVENT_NAME,"workflow_dispatch");
 assert.equal(env.GITHUB_ACTOR,"adinosassist-stack");
 assert.equal(env.GITHUB_TRIGGERING_ACTOR,"adinosassist-stack");
 assert.equal(env.GITHUB_RUN_ATTEMPT,"1");
 assert.match(env.GITHUB_SHA??"",sha);
 assert.match(env.GITHUB_RUN_ID??"",/^[1-9][0-9]{0,19}$/);
 assert.equal(env.EXPECTED_MAIN_SHA,env.GITHUB_SHA);
 assert.equal(env.EXPECTED_DATABASE_ID,DATABASE);
 assert.equal(env.EXPECTED_SCHEMA_SHA256,SCHEMA_SHA256);
 assert.equal(env.AUTHORIZATION,AUTHORIZATION);
 assert.equal(env.RECOVERY_ACCEPTANCE,RECOVERY);
 const read=env.AI_EXPORT_STAGING_D1_READ_TOKEN,write=env.AI_EXPORT_STAGING_D1_WRITE_TOKEN;
 assert.ok(read&&write&&read!==write,"separate dedicated staging read/write credentials required");
 return qualifyCompatibleSchema({databaseId:env.EXPECTED_DATABASE_ID,ddl,expectedSha256:env.EXPECTED_SCHEMA_SHA256});
}
const rows=result=>{
 assert.ok(Array.isArray(result)&&result.length===1&&result[0].success===true&&Array.isArray(result[0].results),"unexpected D1 result");
 return result[0].results;
};
function identity(db){assert.equal(db.uuid,DATABASE);assert.equal(db.name,BUCKET);}
const checkEmpty=async(request,read)=>{
 identity(await request("",read));
 assert.equal(schemaFingerprint(rows(await request("/query",read,SCHEMA_QUERY))),noRows,"staging target not empty");
 assert.deepEqual(rows(await request("/query",read,"PRAGMA quick_check")),[{quick_check:"ok"}]);
};
// Every operation here is GET-only; any unavailable read permission, mismatched
// active version, new binding, non-private bucket or incomplete list blocks DDL.
export async function verifyCompatibleIsolation(request){
 const bucket=await request(R2);
 assert.equal(bucket.name,BUCKET);
 assert.equal((await request(R2+"/domains/managed")).enabled,false);
 const custom=await request(R2+"/domains/custom");
 assert.deepEqual(custom.domains,[]);
 const listing=await request(R2+"/objects",{per_page:1});
 assert.deepEqual(listing.result,[]);
 const info=listing.result_info??{};
 assert.ok(info.is_truncated===undefined||info.is_truncated===false);
 assert.ok(!info.cursor&&(!info.delimited||info.delimited.length===0));
 for(const [worker,version] of Object.entries(BASELINES)){
  const root="/workers/scripts/"+worker;
  const active=await request(root+"/deployments",{per_page:1});
  assert.deepEqual(active.deployments?.[0]?.versions,[{version_id:version,percentage:100}]);
  const settings=await request(root+"/settings");
  assert.ok(Array.isArray(settings.bindings));
  assert.ok(!settings.bindings.some(x=>(x.type==="d1"&&x.id===DATABASE)||(x.type==="r2_bucket"&&x.bucket_name===BUCKET)),"new staging store already bound");
  const binding=(name,type,key,value)=>{
   const matches=settings.bindings.filter(x=>x.name===name);
   assert.equal(matches.length,1);
   assert.equal(matches[0].type,type);
   assert.equal(matches[0][key],value);
  };
  if(worker==="bw-compliance-os"){
   binding("DB","d1","id",CORE_DATABASE);
   binding("EVIDENCE","r2_bucket","bucket_name","bw-compliance-evidence");
  }else{
   binding("DB","d1","id",AUTH_DATABASE);
   if(worker==="bw-dock-private-ai-staging"){
    binding("AI_BUDGET_DB","d1","id",AUTH_DATABASE);
    binding("AI_EXPORT_DB","d1","id",LEGACY_DATABASE);
    binding("EXPORTS","r2_bucket","bucket_name","bw-ai-exports-staging");
   }
  }
 }
 return true;
}
function validateReceipt(receipt,env,plan){
 assert.ok(receipt&&receipt.databaseId===DATABASE&&receipt.bucket===BUCKET&&receipt.sourceSha===env.GITHUB_SHA&&
  receipt.runId===env.GITHUB_RUN_ID&&receipt.schemaSha256===plan.schemaSha256&&receipt.baselineFingerprint===noRows&&
  receipt.stagingOnly===true&&receipt.production===false&&typeof receipt.bookmark==="string"&&
  receipt.bookmark.length>0&&receipt.bookmark.length<=1024,"missing or mismatched preapply receipt");
}
async function preflight({env,request,verifyMain,verifyIsolation}){
 assert.equal(typeof verifyMain,"function");assert.equal(typeof verifyIsolation,"function");
 await verifyMain();
 assert.equal(await verifyIsolation(),true);
 identity(await request("",env.AI_EXPORT_STAGING_D1_WRITE_TOKEN));
 await checkEmpty(request,env.AI_EXPORT_STAGING_D1_READ_TOKEN);
}
export async function prepareCompatibleSchema({env,ddl,request,verifyMain,verifyIsolation}){
 const plan=validateCompatibleDispatch(env,ddl);
 await preflight({env,request,verifyMain,verifyIsolation});
 const recovery=await request("/time_travel/bookmark",env.AI_EXPORT_STAGING_D1_READ_TOKEN);
 const receipt={databaseId:DATABASE,bucket:BUCKET,sourceSha:env.GITHUB_SHA,runId:env.GITHUB_RUN_ID,
  schemaSha256:plan.schemaSha256,baselineFingerprint:noRows,bookmark:recovery.bookmark,stagingOnly:true,production:false};
 validateReceipt(receipt,env,plan);
 await verifyMain();
 return receipt; // caller must persist + upload artifact before apply step
}
export async function applyCompatibleSchema({env,ddl,receipt,request,verifyMain,verifyIsolation}){
 const plan=validateCompatibleDispatch(env,ddl);
 validateReceipt(receipt,env,plan);
 await preflight({env,request,verifyMain,verifyIsolation});
 await verifyMain();
 // Exactly one mutation request using the immutable reviewed DDL. Never
 // retry an ambiguous, rejected, or partial execution. Triggers are parsed
 // by the provider; exact postapply inventory must match local SQLite.
 await request("/query",env.AI_EXPORT_STAGING_D1_WRITE_TOKEN,ddl);
 const read=env.AI_EXPORT_STAGING_D1_READ_TOKEN;
 const actual=rows(await request("/query",read,SCHEMA_QUERY));
 assert.equal(schemaFingerprint(actual),plan.fingerprint,"exact schema readback mismatch");
 for(const table of TABLES)assert.deepEqual(rows(await request("/query",read,"SELECT COUNT(*) AS n FROM "+table)),[{n:0}]);
 assert.deepEqual(rows(await request("/query",read,"PRAGMA quick_check")),[{quick_check:"ok"}]);
 assert.equal(await verifyIsolation(),true);
 await verifyMain();
 return {stagingOnly:true,productionReady:false,schemaSha256:plan.schemaSha256,schemaFingerprint:plan.fingerprint,objects:actual.length,rows:0};
}
async function cf(path,token,{sql,query,envelope=false}={}){
 assert.ok(typeof token==="string"&&token.length,"missing protected credential");
 const url=new URL(CF+path);
 for(const [key,value] of Object.entries(query??{}))url.searchParams.set(key,String(value));
 const response=await fetch(url,{method:sql===undefined?"GET":"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
  ...(sql===undefined?{}:{body:JSON.stringify({sql})}),redirect:"error",signal:AbortSignal.timeout(30000)});
 assert.ok(response.ok,"Cloudflare operation failed: HTTP "+response.status);
 const data=await response.json();
 assert.equal(data.success,true,"Cloudflare operation unsuccessful");
 if(sql!==undefined)assert.ok(Array.isArray(data.result)&&data.result.length&&data.result.every(x=>x.success===true));
 return envelope?data:data.result;
}
async function verifyCurrentMain(env){
 const res=await fetch("https://api.github.com/repos/"+REPO+"/branches/main",{headers:{Authorization:"Bearer "+env.GITHUB_TOKEN,Accept:"application/vnd.github+json"},redirect:"error",signal:AbortSignal.timeout(15000)});
 assert.ok(res.ok,"current main verification failed");
 assert.equal((await res.json()).commit.sha,env.GITHUB_SHA,"main advanced");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const env=process.env,ddl=readFileSync(SCHEMA_PATH,"utf8"),mode=process.argv[2];
  assert.ok(env.RUNNER_TEMP&&env.GITHUB_STEP_SUMMARY);
  const file=env.RUNNER_TEMP+"/ai-export-compatible-staging-recovery.json";
  const options={env,ddl,
    request:(path,token,sql)=>cf(D1+path,token,{sql}),
    verifyMain:()=>verifyCurrentMain(env),
    verifyIsolation:()=>verifyCompatibleIsolation((path,query)=>cf(path,env.DOCK_STAGING_METADATA_TOKEN,{query,envelope:path===R2+"/objects"}))};
  if(mode==="prepare"){
   const receipt=await prepareCompatibleSchema(options);
   writeFileSync(file,JSON.stringify(receipt,null,2)+"\n",{flag:"wx",mode:0o600});
   writeFileSync(env.GITHUB_STEP_SUMMARY,"Compatible staging recovery receipt recorded. Upload the artifact successfully before the schema action.\n",{flag:"a"});
  }else if(mode==="apply"){
   const receipt=JSON.parse(readFileSync(file,"utf8"));
   console.log(JSON.stringify(await applyCompatibleSchema({...options,receipt})));
  }else throw Error("invalid_mode");
 }catch{
  console.error("Compatible staging schema held or failed; preserve recovery receipt and inspect isolated storage before any further action. No automatic retry.");
  process.exitCode=1;
 }
}
