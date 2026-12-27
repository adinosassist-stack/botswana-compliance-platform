/** Future protected schema-only action on the newly provisioned empty staging store.
 * PR/offline tests import this file with synthetic collaborators; no live API
 * is called unless the existing protected workflow dispatches explicit modes.
 */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {ACCOUNT,DATABASE,BUCKET,BASELINES,CORE_DATABASE,LEGACY_DATABASE,AUTH_DATABASE,SCHEMA_SHA256,SCHEMA_PATH,SCHEMA_QUERY,TABLES,
 qualifyCompatibleSchema,schemaFingerprint} from "./ai-export-compatible-staging-profile.mjs";
export const AUTHORIZATION="APPLY_AI_EXPORT_COMPATIBLE_STAGING_SCHEMA_ONLY";
export const RECOVERY="ACCEPT_AI_EXPORT_COMPATIBLE_STAGING_TIME_TRAVEL_RECOVERY";
export const DIAGNOSTIC_AUTHORIZATION="DIAGNOSE_AI_EXPORT_COMPATIBLE_STAGING_READ_ONLY";
export const DIAGNOSTIC_RECOVERY="DO_NOT_RUN";
const REPO="adinosassist-stack/botswana-compliance-platform";
const CF="https://api.cloudflare.com/client/v4/accounts/"+ACCOUNT;
const D1="/d1/database/"+DATABASE;
const R2="/r2/buckets/"+BUCKET;
const sha=/^[a-f0-9]{40}$/;
const noRows=schemaFingerprint([]);
function validateDispatch(env,ddl,authorization,recovery){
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
 assert.equal(env.AUTHORIZATION,authorization);
 assert.equal(env.RECOVERY_ACCEPTANCE,recovery);
 const read=env.AI_EXPORT_STAGING_D1_READ_TOKEN,write=env.AI_EXPORT_STAGING_D1_WRITE_TOKEN;
 assert.ok(read&&write&&read!==write,"separate dedicated staging read/write credentials required");
 return qualifyCompatibleSchema({databaseId:env.EXPECTED_DATABASE_ID,ddl,expectedSha256:env.EXPECTED_SCHEMA_SHA256});
}
export function validateCompatibleDispatch(env,ddl){
 return validateDispatch(env,ddl,AUTHORIZATION,RECOVERY);
}
// Only fixed stage identifiers, a bounded classification and HTTP status
// may escape the diagnostic. Never emit provider bodies, raw exceptions,
// credentials, URLs, bookmark values or assertion actual/expected values.
export class CompatibleHttpError extends Error{
 constructor(status){super("provider HTTP request failed");this.status=status;}
}
class DiagnosticFailure extends Error{
 constructor(stage,error){
  super("compatible staging diagnostic check failed");
  this.stage=stage;
  this.reason=error instanceof CompatibleHttpError?"http_error":
   error instanceof assert.AssertionError?"contract_violation":"operation_failed";
  if(error instanceof CompatibleHttpError&&Number.isInteger(error.status)&&error.status>=100&&error.status<=599)
   this.httpStatus=error.status;
 }
}
const direct=(_stage,operation)=>operation();
async function checked(stage,operation){
 try{return await operation();}
 catch(error){if(error instanceof DiagnosticFailure)throw error;throw new DiagnosticFailure(stage,error);}
}
const rows=result=>{
 assert.ok(Array.isArray(result)&&result.length===1&&result[0].success===true&&Array.isArray(result[0].results),"unexpected D1 result");
 return result[0].results;
};
function identity(db){assert.equal(db.uuid,DATABASE);assert.equal(db.name,BUCKET);}
const checkEmpty=async(request,read,check=direct)=>{
 await check("d1_read_identity",async()=>identity(await request("",read)));
 await check("d1_empty_application_inventory",async()=>assert.equal(schemaFingerprint(rows(await request("/query",read,SCHEMA_QUERY))),noRows,"staging target not empty"));
 await check("d1_integrity",async()=>assert.deepEqual(rows(await request("/query",read,"PRAGMA quick_check")),[{quick_check:"ok"}]));
};
// Every operation here is GET-only; any unavailable read permission, mismatched
// active version, new binding, non-private bucket or incomplete list blocks DDL.
export async function verifyCompatibleIsolation(request,check=direct,{readOnlyDiagnostic=false}={}){
 await check("r2_bucket_identity",async()=>assert.equal((await request(R2)).name,BUCKET));
 await check("r2_managed_domain_private",async()=>assert.equal((await request(R2+"/domains/managed")).enabled,false));
 await check("r2_no_custom_domains",async()=>assert.deepEqual((await request(R2+"/domains/custom")).domains,[]));
 await check("r2_empty_object_listing",async()=>{
  const listing=await request(R2+"/objects",{per_page:1});
  assert.deepEqual(listing.result,[]);
  const info=listing.result_info??{};
  assert.ok(info.is_truncated===undefined||info.is_truncated===false);
  assert.ok(!info.cursor&&(!info.delimited||info.delimited.length===0));
 });
 for(const [worker,version] of Object.entries(BASELINES)){
  const root="/workers/scripts/"+worker;
  await check("worker_version_"+worker,async()=>{
   const active=await request(root+"/deployments",{per_page:1});
   assert.deepEqual(active.deployments?.[0]?.versions,[{version_id:version,percentage:100}]);
  });
  await check("worker_bindings_"+worker,async()=>{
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
     if(readOnlyDiagnostic){
      const storage=settings.bindings.filter(x=>x.type==="d1"||x.type==="r2_bucket");
      assert.deepEqual(storage.map(({name,type,id})=>({name,type,id})),[{name:"DB",type:"d1",id:AUTH_DATABASE}]);
      assert.ok(!settings.bindings.some(x=>["AI_BUDGET_DB","AI_EXPORT_DB","EXPORTS"].includes(x.name)));
     }else{
      binding("AI_BUDGET_DB","d1","id",AUTH_DATABASE);
      binding("AI_EXPORT_DB","d1","id",LEGACY_DATABASE);
      binding("EXPORTS","r2_bucket","bucket_name","bw-ai-exports-staging");
     }
    }
   }
  });
 }
 return true;
}
function validateReceipt(receipt,env,plan){
 assert.ok(receipt&&receipt.databaseId===DATABASE&&receipt.bucket===BUCKET&&receipt.sourceSha===env.GITHUB_SHA&&
  receipt.runId===env.GITHUB_RUN_ID&&receipt.schemaSha256===plan.schemaSha256&&receipt.baselineFingerprint===noRows&&
  receipt.stagingOnly===true&&receipt.production===false&&typeof receipt.bookmark==="string"&&
  receipt.bookmark.length>0&&receipt.bookmark.length<=1024,"missing or mismatched preapply receipt");
}
async function preflight({env,request,verifyMain,verifyIsolation,check=direct}){
 assert.equal(typeof verifyMain,"function");assert.equal(typeof verifyIsolation,"function");
 await check("current_main_before_reads",verifyMain);
 await check("isolation",async()=>assert.equal(await verifyIsolation(check),true));
 await check("d1_write_credential_identity_get_only",async()=>identity(await request("",env.AI_EXPORT_STAGING_D1_WRITE_TOKEN)));
 await checkEmpty(request,env.AI_EXPORT_STAGING_D1_READ_TOKEN,check);
}
// No recovery receipt is persisted in this mode. Even if a future preflight
// change accidentally attempts a mutation, restrict D1 calls to exact GETs
// and the two immutable read-only SQL statements with the read credential.
export async function diagnoseCompatibleSchema({env,ddl,request,verifyMain,verifyIsolation}){
 const result={mode:"compatible_staging_read_only",stagingOnly:true,production:false,schemaWrites:0,receiptPersisted:false};
 try{
  const read=env.AI_EXPORT_STAGING_D1_READ_TOKEN,write=env.AI_EXPORT_STAGING_D1_WRITE_TOKEN;
  await checked("d1_read_credential_present",()=>assert.ok(typeof read==="string"&&read.length));
  await checked("d1_write_credential_present",()=>assert.ok(typeof write==="string"&&write.length));
  await checked("d1_credential_separation",()=>assert.notEqual(read,write));
  await checked("metadata_credential_present",()=>assert.ok(typeof env.DOCK_STAGING_METADATA_TOKEN==="string"&&env.DOCK_STAGING_METADATA_TOKEN.length));
  const r2Metadata=env.AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN;
  await checked("r2_metadata_credential_present",()=>assert.ok(typeof r2Metadata==="string"&&r2Metadata.length));
  await checked("metadata_credential_separation",()=>assert.equal(new Set([read,write,env.DOCK_STAGING_METADATA_TOKEN,r2Metadata]).size,4));
  await checked("dispatch_and_schema_qualification",()=>validateDispatch(env,ddl,DIAGNOSTIC_AUTHORIZATION,DIAGNOSTIC_RECOVERY));
  const readOnly=(path,token,sql)=>{
   const allowed=(path===""&&sql===undefined&&(token===read||token===write))||
    (path==="/time_travel/bookmark"&&token===read&&sql===undefined)||
    (path==="/query"&&token===read&&(sql===SCHEMA_QUERY||sql==="PRAGMA quick_check"));
   assert.ok(allowed,"diagnostic operation is not read-only");
   return request(path,token,sql);
  };
  await preflight({env,request:readOnly,verifyMain,verifyIsolation,check:checked});
  await checked("d1_time_travel_bookmark",async()=>{
   const recovery=await readOnly("/time_travel/bookmark",read);
   assert.ok(typeof recovery.bookmark==="string"&&recovery.bookmark.length>0&&recovery.bookmark.length<=1024);
  });
  await checked("current_main_after_bookmark",verifyMain);
  return {...result,status:"passed",bookmarkAvailable:true};
 }catch(error){
  const failure=error instanceof DiagnosticFailure?error:new DiagnosticFailure("diagnostic_internal",error);
  return {...result,status:"failed",stage:failure.stage,reason:failure.reason,
   ...(failure.httpStatus===undefined?{}:{httpStatus:failure.httpStatus})};
 }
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
 if(!response.ok)throw new CompatibleHttpError(response.status);
 const data=await response.json();
 assert.equal(data.success,true,"Cloudflare operation unsuccessful");
 if(sql!==undefined)assert.ok(Array.isArray(data.result)&&data.result.length&&data.result.every(x=>x.success===true));
 return envelope?data:data.result;
}
async function listCompatibleStagingR2Objects(env){
 const token=env.DOCK_STAGING_METADATA_TOKEN;
 const identity=await cf("/tokens/verify",token);
 assert.equal(identity.status,"active");
 assert.match(identity.id,/^[a-f0-9]{32}$/);
 // R2 bucket-item permissions are S3-only. Derive the S3 credential from
 // the verified account token and keep the secret out of the command line.
 const listing=JSON.parse(execFileSync("aws",[
  "s3api","list-objects-v2","--bucket",BUCKET,"--max-keys","1",
  "--endpoint-url","https://"+ACCOUNT+".r2.cloudflarestorage.com",
  "--region","auto","--no-paginate","--no-cli-pager","--output","json"
 ],{
  encoding:"utf8",timeout:30000,maxBuffer:65536,stdio:["ignore","pipe","pipe"],
  env:{PATH:env.PATH,AWS_CONFIG_FILE:"/dev/null",AWS_SHARED_CREDENTIALS_FILE:"/dev/null",
   AWS_EC2_METADATA_DISABLED:"true",AWS_MAX_ATTEMPTS:"1",AWS_ACCESS_KEY_ID:identity.id,
   AWS_SECRET_ACCESS_KEY:createHash("sha256").update(token).digest("hex")}
 }));
 assert.equal(listing.Name,BUCKET);
 assert.equal(listing.KeyCount,0);
 assert.equal(listing.IsTruncated,false);
 assert.deepEqual(listing.Contents??[],[]);
 assert.deepEqual(listing.CommonPrefixes??[],[]);
 assert.equal(listing.NextContinuationToken,undefined);
 return {result:[],result_info:{is_truncated:false}};
}
async function verifyCurrentMain(env){
 const res=await fetch("https://api.github.com/repos/"+REPO+"/branches/main",{headers:{Authorization:"Bearer "+env.GITHUB_TOKEN,Accept:"application/vnd.github+json"},redirect:"error",signal:AbortSignal.timeout(15000)});
 if(!res.ok)throw new CompatibleHttpError(res.status);
 assert.equal((await res.json()).commit.sha,env.GITHUB_SHA,"main advanced");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const env=process.env,ddl=readFileSync(SCHEMA_PATH,"utf8"),mode=process.argv[2];
  if(mode!=="diagnose")assert.ok(env.RUNNER_TEMP&&env.GITHUB_STEP_SUMMARY);
  const file=env.RUNNER_TEMP+"/ai-export-compatible-staging-recovery.json";
  const options={env,ddl,
    request:(path,token,sql)=>cf(D1+path,token,{sql}),
    verifyMain:()=>verifyCurrentMain(env),
    verifyIsolation:check=>verifyCompatibleIsolation((path,query)=>{
     if(mode==="diagnose"&&path===R2+"/objects")return listCompatibleStagingR2Objects(env);
     const r2MetadataPath=path===R2||path===R2+"/domains/managed"||path===R2+"/domains/custom";
     const token=mode==="diagnose"&&r2MetadataPath?env.AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN:env.DOCK_STAGING_METADATA_TOKEN;
     return cf(path,token,{query,envelope:path===R2+"/objects"});
    },check,{readOnlyDiagnostic:mode==="diagnose"})};
  if(mode==="diagnose"){
   const result=await diagnoseCompatibleSchema(options);
   console.log(JSON.stringify(result));
   if(result.status!=="passed")process.exitCode=1;
  }else if(mode==="prepare"){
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
