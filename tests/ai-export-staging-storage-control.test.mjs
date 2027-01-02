import {test} from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {handleAiExportStagingStorageControl,AI_EXPORT_STORAGE_CONTROL_PATH} from "../cloudflare/src/ai-export-staging-storage-control.js";
const origin="https://ai-staging.thebedesk.com",database="f962cc50-9cdb-4a20-a6ad-1b378c39f6ad",bucket="bw-ai-exports-production-compatible-staging";
function setup(){
 const base="dock-fixture-"+"a".repeat(32),tenant=base+"-tenant",actor=base+"-user",calls=[];
 const db={prepare(sql){return {bind(...args){return {async first(){calls.push({sql,args});return {n:0}},async run(){calls.push({sql,args});return {success:true,meta:{changes:0}}}}}}},async batch(items){calls.push({batch:items.length});return items.map(()=>({success:true}))}};
 const EXPORTS={async list(){return {objects:[],truncated:false}},async delete(key){calls.push({delete:key})}};
 const deadline=Date.now()+300000,control="c".repeat(64);
 const env={APP_ENV:"staging",DOCK_STAGING_PROVIDER:"openai-document",THEBE_AI_COMPATIBLE_STAGING_PDF_ENABLED:"true",DOCK_STAGING_ADMISSION_ENABLED:"true",
  AI_EXPORT_STAGING_DATABASE_ID:database,AI_EXPORT_STAGING_BUCKET:bucket,AI_EXPORT_DB:db,DB:{},AI_BUDGET_DB:{},EXPORTS,EVIDENCE:{},
  DOCK_RESEARCH_FIXTURE_TENANT_ID:tenant,DOCK_RESEARCH_FIXTURE_USER_ID:actor,DOCK_DOCUMENT_WINDOW_DEADLINE:String(deadline),
  DOCK_DOCUMENT_WINDOW_CONTROL:control,DOCK_STAGING_ACCESS_TEAM_ORIGIN:"https://test.cloudflareaccess.com",DOCK_STAGING_ACCESS_AUD:"a".repeat(64)};
 return {env,calls,deadline,control};
}
function access(){
 const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048}),jwk={...publicKey.export({format:"jwk"}),alg:"RS256",use:"sig",kid:"test-key"};
 const enc=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
 const payload=enc({alg:"RS256",kid:jwk.kid})+"."+enc({iss:"https://test.cloudflareaccess.com",aud:["a".repeat(64)],sub:"synthetic-test",exp:Math.floor(Date.now()/1000)+600});
 return {token:payload+"."+sign("RSA-SHA256",Buffer.from(payload),privateKey).toString("base64url"),
  fetchImpl:async url=>{assert.equal(url,"https://test.cloudflareaccess.com/cdn-cgi/access/certs");return Response.json({keys:[jwk]})}};
}
test("rejects production, missing, aliased and wrong-resource bindings before database access",async()=>{
 const {env,calls,control}=setup(),request=()=>new Request(origin+AI_EXPORT_STORAGE_CONTROL_PATH,{method:"POST",headers:{origin,"x-dock-rehearsal-action":"export_inventory","x-dock-rehearsal-control":control}});
 for(const patch of [{APP_ENV:"production"},{AI_EXPORT_STAGING_DATABASE_ID:"production"},{AI_EXPORT_STAGING_BUCKET:"production"},{AI_EXPORT_DB:env.DB},{EXPORTS:env.EVIDENCE},{DOCK_RESEARCH_FIXTURE_USER_ID:"wrong"},{DOCK_DOCUMENT_WINDOW_CONTROL:undefined}])
  assert.equal((await handleAiExportStagingStorageControl(request(),{...env,...patch})).status,404);
 assert.equal(calls.length,0);
});
test("requires verified Access, rejects arbitrary actions and nonempty request bodies",async()=>{
 const {env,control}=setup(),auth=access(),request=(action,body)=>new Request(origin+AI_EXPORT_STORAGE_CONTROL_PATH,{method:"POST",headers:{origin,
  "x-dock-rehearsal-action":action,"x-dock-rehearsal-control":control,"cf-access-jwt-assertion":auth.token},...(body===undefined?{}:{body})});
 const noAssertion=request("export_inventory");noAssertion.headers.delete("cf-access-jwt-assertion");
 assert.equal((await handleAiExportStagingStorageControl(noAssertion,env,{fetchImpl:async()=>assert.fail("missing assertion contacted Access")})).status,404);
 assert.equal((await handleAiExportStagingStorageControl(request("export_inventory"),env,{fetchImpl:async()=>new Response(null,{status:503})})).status,404);
 assert.equal((await handleAiExportStagingStorageControl(request("arbitrary_sql"),env,{fetchImpl:auth.fetchImpl})).status,404);
 assert.equal((await handleAiExportStagingStorageControl(request("export_inventory","{}"),env,{fetchImpl:auth.fetchImpl})).status,404);
 const response=await handleAiExportStagingStorageControl(request("export_inventory"),env,{fetchImpl:auth.fetchImpl});
 assert.equal(response.status,200);assert.deepEqual(await response.json(),{ok:true,counts:{ai_document_export_jobs:0,ai_document_export_quota:0,ai_document_drafts:0},erasureFences:0,objects:0});
});
test("cleanup refuses pre-deadline calls, unsafe keys and truncated inventories",async()=>{
 const {env,control,deadline}=setup(),auth=access(),request=()=>new Request(origin+AI_EXPORT_STORAGE_CONTROL_PATH,{method:"POST",headers:{origin,
  "x-dock-rehearsal-action":"export_cleanup","x-dock-rehearsal-control":control,"cf-access-jwt-assertion":auth.token}});
 assert.equal((await handleAiExportStagingStorageControl(request(),env,{fetchImpl:auth.fetchImpl,now:()=>deadline-1})).status,409);
 env.DOCK_DOCUMENT_WINDOW_DEADLINE=String(deadline-1);
 env.EXPORTS={async list(){return {objects:[{key:"ai-exports/"+env.DOCK_RESEARCH_FIXTURE_TENANT_ID+"/../other"}],truncated:false}},async delete(){assert.fail("unsafe key deleted")}};
 assert.equal((await handleAiExportStagingStorageControl(request(),env,{fetchImpl:auth.fetchImpl,now:()=>deadline+1000})).status,409);
 env.EXPORTS={async list(){return {objects:[],truncated:true,cursor:"next"}},async delete(){assert.fail("truncated inventory deleted")}};
 assert.equal((await handleAiExportStagingStorageControl(request(),env,{fetchImpl:auth.fetchImpl,now:()=>deadline+1000})).status,409);
});
test("cleanup deletes only the synthetic actor rows after expiry and verifies empty storage",async()=>{
 const {env,control,deadline,calls}=setup(),auth=access();env.DOCK_DOCUMENT_WINDOW_DEADLINE=String(deadline-1);
 const request=new Request(origin+AI_EXPORT_STORAGE_CONTROL_PATH,{method:"POST",headers:{origin,
  "x-dock-rehearsal-action":"export_cleanup","x-dock-rehearsal-control":control,"cf-access-jwt-assertion":auth.token}});
 const response=await handleAiExportStagingStorageControl(request,env,{fetchImpl:auth.fetchImpl,now:()=>deadline+1000});
 assert.equal(response.status,200);const data=await response.json();assert.equal(data.remaining.objects,0);assert.ok(calls.some(x=>x.batch===3));
});
