import {createHash} from "node:crypto";
import {test} from "node:test";
import assert from "node:assert/strict";
import {runDockStagingResearch} from "../scripts/run-dock-staging-research.mjs";
import {ACCOUNT,DATABASE,client,safeD1MessageHint,validateInputs,verifyInitialInventory,verifyCurrentDeployment,provisionInertResources,verifyActivationReadiness,verifyRelease747RecoveryBookmarks,BOOKMARK_DIAGNOSTIC_AUTH} from "../scripts/dock-provision-inert-resources.mjs";
import {DOCK_HOST,DOCK_WORKER,AI_WORKER,PRIVATE_DOCK_BACKEND} from "../scripts/dock-hosted-ingress-guard.mjs";
const version="11111111-2222-4333-8444-555555555555", db="11111111-2222-4333-8444-666666666666", app="11111111-2222-4333-8444-777777777777", zone="a".repeat(32);
const vars={APP_ENV:"staging",DOCK_STAGING_RESEARCH_ENABLED:"false",THEBE_GENERAL_AI_ENABLED:"false",THEBE_GENERAL_AI_RESEARCH_ENABLED:"false",AI_FEATURES_DEFAULT:"off",THEBE_INTERNAL_AUTONOMY_ENABLED:"false",AGENT_BOUNDED_TASK_EXECUTION_ENABLED:"0",THEBE_LIVE_VOICE_ENABLED:"false",THEBE_MARKETING_VOICE_ENABLED:"false",PAYMENT_PROVIDER:"none",REGISTRATION_MODE:"hold"};
const settings={bindings:Object.entries(vars).map(([name,text])=>({name,text,type:"plain_text"}))};
const subdomain={enabled:false,previews_enabled:false};
function inventory(){return {apps:[],domains:[],routes:[],dns:[],databases:[],workspaceSubdomain:subdomain,backendSubdomain:subdomain,settings:structuredClone(settings)}}
test("rejects production, credentials absent, wrong version, collisions, and active binding",()=>{
 const env={GITHUB_REPOSITORY:"adinosassist-stack/botswana-compliance-platform",GITHUB_REF:"refs/heads/main",GITHUB_ACTOR:"adinosassist-stack",GITHUB_SHA:"a".repeat(40),EXPECTED_SHA:"a".repeat(40),AUTHORIZATION:"PROVISION_INERT_DOCK_STAGING",CLOUDFLARE_ACCOUNT_ID:ACCOUNT,CLOUDFLARE_API_TOKEN:"mock",DOCK_STAGING_BOOTSTRAP_VERSION_ID:version,DOCK_STAGING_TESTER_EMAILS:"test@example.invalid"};
 assert.deepEqual(validateInputs(env),["test@example.invalid"]);
 const preflightEnv={...env,AUTHORIZATION:"PREFLIGHT_DOCK_STAGING_ACTIVATION",DOCK_STAGING_BOOTSTRAP_VERSION_ID:"",DOCK_ROLLBACK_WORKSPACE_VERSION:version,DOCK_ROLLBACK_BACKEND_VERSION:db};
 assert.deepEqual(validateInputs(preflightEnv),["test@example.invalid"]);
 for(const patch of [{DOCK_ROLLBACK_WORKSPACE_VERSION:""},{DOCK_ROLLBACK_BACKEND_VERSION:"not-a-uuid"}])assert.throws(()=>validateInputs({...preflightEnv,...patch}));
 for(const patch of [{GITHUB_REF:"refs/heads/test"},{GITHUB_ACTOR:"thusico"},{EXPECTED_SHA:"b".repeat(40)},{AUTHORIZATION:"PREFLIGHT_ONLY"},{CLOUDFLARE_API_TOKEN:""},{DOCK_STAGING_TESTER_EMAILS:"*"}])assert.throws(()=>validateInputs({...env,...patch}));
 assert.equal(verifyInitialInventory(inventory()),true);
 for(const mutate of [x=>x.dns.push({name:DOCK_HOST}),x=>x.apps.push({domain:"*.thebedesk.com"}),x=>x.databases.push({name:DATABASE}),x=>x.domains.push({service:AI_WORKER}),x=>x.settings.bindings.push({name:"DB",type:"d1"}),x=>x.workspaceSubdomain={enabled:true,previews_enabled:false}]){
   const x=inventory();mutate(x);assert.throws(()=>verifyInitialInventory(x));
 }
 assert.throws(()=>verifyCurrentDeployment({deployments:[{versions:[{version_id:version,percentage:50}]}]},version));
});
function mock({collision=false,wrongPolicy=false}={}){
 const calls=[],state=inventory();
 if(collision)state.dns.push({name:DOCK_HOST});
 let policy=[],schemaApplied=false;
 const api=async(method,raw,body)=>{
  const p=raw.split("?")[0];calls.push({method,p,body});
  if(method==="GET"){
   if(p==="/zones")return {result:[{id:zone,name:"thebedesk.com",status:"active",account:{id:ACCOUNT}}]};
   if(p==="/zones/"+zone+"/access/apps")return {result:[]};
   if(p.endsWith("/access/apps"))return {result:state.apps};
   if(p.endsWith("/policies"))return {result:policy};
   if(p.endsWith("/workers/domains"))return {result:state.domains};
   if(p.endsWith("/workers/routes"))return {result:state.routes};
   if(p.endsWith("/dns_records"))return {result:state.dns};
   if(p.endsWith("/d1/database"))return {result:state.databases};
   if(p.endsWith("/d1/database/"+db))return {result:{uuid:db,name:DATABASE}};
   if(p.endsWith("/subdomain"))return {result:subdomain};
   if(p.endsWith("/settings"))return {result:state.settings};
   if(p.endsWith("/deployments"))return {result:{deployments:[{versions:[{version_id:version,percentage:100}]}]}};
  }
  if(method==="POST"&&p.endsWith("/d1/database")){const result={uuid:db,name:DATABASE};state.databases.push(result);return {result};}
  if(method==="POST"&&p.endsWith("/query")){
   if(body.sql)return {result:[{success:true,results:[]}]};
   if(!schemaApplied){schemaApplied=true;assert.ok(body.batch.every(x=>!x.sql.startsWith("--")));assert.ok(body.batch.some(x=>x.sql.startsWith("CREATE TABLE dock_staging_identity")));return {result:body.batch.map(()=>({success:true,results:[]}))}}
   return {result:[{success:true,results:[{database_id:db,environment:"dock-hosted-staging"}]},{success:true,results:[{users:0,tenants:0,sessions:0}]},{success:true,results:[]}]};
  }
  if(method==="POST"&&p.endsWith("/access/apps")){const result={id:app,aud:"test-audience",...body};state.apps.push(result);return {result}}
  if(method==="POST"&&p.endsWith("/policies")){policy=[wrongPolicy?{...body,decision:"bypass"}:body];return {result:policy[0]}}
  if(method==="PUT"&&p.endsWith("/workers/domains")){const result={id:"test-domain",zone_name:"thebedesk.com",...body};state.domains.push(result);return {result}}
  throw Error("unexpected mock call "+method+" "+p);
 };
 return {api,calls};
}
test("provisioning creates isolated schema and exact allow policy before attaching inert domain",async()=>{
 const {api,calls}=mock();let checks=0;
 const r=await provisionInertResources({api,emails:["test@example.invalid"],expectedVersion:version,assertMain:async()=>{checks++}});
 assert.equal(r.inert,true);assert.equal(r.databaseId,db);assert.equal(r.hostname,DOCK_HOST);
 assert.ok(checks>=4);
 const writes=calls.filter(x=>x.method!=="GET");
 assert.equal(writes.at(-1).method,"PUT");
 assert.ok(writes.at(-2).p.endsWith("/policies"));
});
test("collision stops all writes; unsafe Access policy stops domain attachment",async()=>{
 for(const opts of [{collision:true},{wrongPolicy:true}]){
  const {api,calls}=mock(opts);
  await assert.rejects(provisionInertResources({api,emails:["test@example.invalid"],expectedVersion:version,assertMain:async()=>{}}));
  assert.equal(calls.some(x=>x.method==="PUT"),false);
  if(opts.collision)assert.equal(calls.some(x=>x.method!=="GET"),false);
 }
});

test("activation preflight reads only and rejects a drifted backend binding",async()=>{
 const {api,calls}=mock();
 const emails=["test@example.invalid"];
 await provisionInertResources({api,emails,expectedVersion:version,assertMain:async()=>{}});
 calls.length=0;
 const isolatedId="c63255cf-c589-4f6b-99c7-2d2e437566b5";
 let bindingId=isolatedId;
 let backendDeploymentReads=0;
 let driftBackend=false;
 const readApi=async(method,path)=>{
  assert.equal(method,"GET");
  const response=await api(method,path);
  const endpoint=path.split("?")[0];
  if(endpoint.endsWith("/d1/database"))return {result:[{name:DATABASE,uuid:isolatedId}]};
  if(endpoint.endsWith("/"+PRIVATE_DOCK_BACKEND+"/deployments")&&driftBackend&&++backendDeploymentReads===2){
   return {result:{deployments:[{versions:[{version_id:db,percentage:100}]}]}};
  }
  if(endpoint.endsWith("/"+PRIVATE_DOCK_BACKEND+"/settings")){
   return {result:{bindings:[...response.result.bindings,{name:"DB",type:"d1",id:bindingId}]}};
  }
  return response;
 };
 const options={api:readApi,emails,expectedVersion:version};
 assert.deepEqual(await verifyActivationReadiness(options),{ok:true,hostname:DOCK_HOST,databaseId:isolatedId,inert:true,rollbackVersions:{workspace:version,backend:version}});
 const pinned=await verifyActivationReadiness({...options,expectedBackendVersion:version});
 assert.deepEqual(pinned.rollbackVersions,{workspace:version,backend:version});
 assert.equal(pinned.inert,false);
 await assert.rejects(verifyActivationReadiness({...options,expectedBackendVersion:db}),/inert_deployment_identity_mismatch/);
 bindingId=db;
 await assert.rejects(verifyActivationReadiness(options),/backend_database_binding_mismatch/);
 bindingId=isolatedId;
 driftBackend=true;
 await assert.rejects(verifyActivationReadiness(options),/inert_deployment_identity_mismatch/);
 assert.ok(calls.every(call=>call.method==="GET"));
});

test("protected staging rehearsal restores both versions and removes the fixture after a failed check",async()=>{
 const {api}=mock();
 const emails=["test@example.invalid"];
 await provisionInertResources({api,emails,expectedVersion:version,assertMain:async()=>{}});
 const isolatedId="c63255cf-c589-4f6b-99c7-2d2e437566b5";
 const events=[];
 const rehearsalApi=async(method,path,body)=>{
  const endpoint=path.split("?")[0];
  if(endpoint.endsWith("/d1/database/"+isolatedId+"/query")){
   if(body.batch){
    events.push(body.batch[0].sql.startsWith("INSERT")?"create":"remove");
    return {result:body.batch.map(()=>({success:true}))};
   }
   const row=body.sql.includes("dock_staging_identity")
    ? {database_id:isolatedId,environment:"dock-hosted-staging"}
    : {n:0};
   return {result:[{success:true,results:[row]}]};
  }
  const response=await api(method,path,body);
  if(endpoint.endsWith("/d1/database"))return {result:[{name:DATABASE,uuid:isolatedId}]};
  if(endpoint.endsWith("/"+PRIVATE_DOCK_BACKEND+"/settings")){
   return {result:{bindings:[...response.result.bindings,{name:"DB",type:"d1",id:isolatedId}]}};
  }
  return response;
 };
 await assert.rejects(runDockStagingResearch({
  api:rehearsalApi,emails,expectedVersion:version,assertMain:async()=>{},
  sessionSecret:"offline-staging-secret-32-characters",accessToken:"header.payload.signature",
  activate:async()=>{events.push("activate");},
  restore:async versions=>{
   assert.deepEqual(versions,{workspace:version,backend:version});
   events.push("restore");
  },
  fetchImpl:async()=>new Response(null,{status:503}),
 }),/Missing session expected HTTP 401, received 503/);
 assert.deepEqual(events,["create","activate","restore","remove"]);
});

test("Dock D1 failure evidence classifies documented limits and logs only bounded metadata", async t=>{
 const output=[];
 t.mock.method(console,"error",value=>output.push(String(value)));
 const endpoint="/accounts/"+ACCOUNT+"/d1/database/c63255cf-c589-4f6b-99c7-2d2e437566b5/query";
 const examples=[
  [400,7500,"Your account has exceeded D1's free tier daily row write limit.","daily_write_limit"],
  [400,7500,"Your account has exceeded D1's free tier daily row read limit.","daily_read_limit"],
  [400,7500,"Exceeded maximum DB size.","storage_limit"],
  [400,7500,"maximum account storage limit","storage_limit"],
  [400,7429,"DB overloaded","overloaded"],
  [400,7500,"SQLITE_AUTH","authorization"],
  [400,7500,"CHECK constraint failed","constraint"],
  [400,7500,"syntax error","sql"],
  [503,7500,"unknown","upstream_failure"],
  [400,7500,"unknown","unclassified"],
 ];
 for(const [status,code,message,reason] of examples){
  const api=client("never-log-token",async()=>new Response(JSON.stringify({
   success:false,errors:[{code,message:message+" never-log-provider-message"}]
  }),{status,headers:{"cf-ray":"0123456789abcdef-JNB"}}));
  const responseMessage=message+" never-log-provider-message";
  const messageHint=safeD1MessageHint(responseMessage);
  const messageFingerprint=createHash("sha256").update(responseMessage).digest("hex").slice(0,16);
  await assert.rejects(api("POST",endpoint,{sql:"never-log-sql",params:["never-log-parameter"]}),error=>{
   assert.deepEqual(error.dockD1Failure,{status,reason,codes:[code],messageHint,messageFingerprint,rayId:"0123456789abcdef-JNB"});
   return true;
  });
  assert.deepEqual(JSON.parse(output.at(-1)),{phase:"dock_d1_request_failed",status,reason,codes:[code],messageHint,messageFingerprint,rayId:"0123456789abcdef-JNB"});
 }
 const badRay=client("never-log-token",async()=>new Response(JSON.stringify({success:false,errors:[{code:7500,message:"unknown"}]}),{status:400,headers:{"cf-ray":"never-log-invalid-ray"}}));
 await assert.rejects(badRay("POST",endpoint,{sql:"never-log-sql"}),error=>!Object.hasOwn(error.dockD1Failure,"rayId"));
 assert.doesNotMatch(output.join("\n"),/never-log-/);
 assert.ok(output.every(line=>JSON.parse(line).messageHint.length<=140),"safe error hint is bounded");
});


test("D1 error hints redact SQL, email, credentials and synthetic fixture identifiers", () => {
  const hint = safeD1MessageHint("SQLITE_AUTH: not authorized for user@example.com token=never-log-token dock-fixture-0123456789abcdef0123456789abcdef-tenant");
  assert.equal(hint, "SQLITE_AUTH NOT AUTHORIZED");
  assert.doesNotMatch(hint, /user@example\.com|never-log-token|dock-fixture-[a-f0-9]{32}/);

  const constraintHint = safeD1MessageHint("FOREIGN KEY constraint failed: private payload");
  assert.equal(constraintHint, "FOREIGN KEY CONSTRAINT FAILED");
  const sqlHint = safeD1MessageHint("D1_EXEC_ERROR: INSERT INTO tenants (id,name) VALUES ('private-id','private-name')");
  assert.equal(sqlHint, "UNCLASSIFIED_MESSAGE");
  assert.doesNotMatch(sqlHint, /INSERT INTO|private-id|private-name/);
});

test("read-only preflight failures report fixed endpoint categories and never raw request or response data",async()=>{
 const captures=[],old=console.error;
 console.error=(...args)=>captures.push(args.join(" "));
 try{
  const account="/accounts/"+ACCOUNT,secret="do-not-log-sensitive-marker";
  const cases=[
   ["/zones?name="+secret,"zone_inventory"],
   [account+"/access/apps?test="+secret,"account_access_apps"],
   ["/zones/"+zone+"/access/apps","zone_access_apps"],
   [account+"/access/apps/"+app+"/policies","access_app_policies"],
   [account+"/workers/domains","worker_domains"],
   ["/zones/"+zone+"/workers/routes","zone_worker_routes"],
   ["/zones/"+zone+"/dns_records","zone_dns_records"],
   [account+"/d1/database","d1_inventory"],
   [account+"/workers/scripts/"+DOCK_WORKER+"/settings","workspace_settings"],
   [account+"/workers/scripts/"+PRIVATE_DOCK_BACKEND+"/deployments","backend_deployments"],
   [account+"/workers/scripts/"+AI_WORKER+"/subdomain","ai_subdomain"],
   ["/accounts/"+ACCOUNT+"/d1/database/c63255cf-c589-4f6b-99c7-2d2e437566b5/time_travel/bookmark","dock_auth_recovery_bookmark"],
   ["/accounts/"+ACCOUNT+"/d1/database/f962cc50-9cdb-4a20-a6ad-1b378c39f6ad/time_travel/bookmark","compatible_export_recovery_bookmark"],
   ["/accounts/"+ACCOUNT+"/d1/database/ee6ddc6b-9de7-43f5-97e8-39442f1d1135/time_travel/bookmark","legacy_export_recovery_bookmark"],
   ["/unknown/"+secret,"unclassified_get"],
  ];
  for(const [path,endpointCategory] of cases){
   const api=client(secret,async()=>new Response(JSON.stringify({success:false,errors:[{code:9109,message:secret},{code:secret,message:secret}]}),{status:403}));
   await assert.rejects(api("GET",path),error=>{
    assert.equal(error.message,"cloudflare_request_failed_GET_403");
    assert.deepEqual(error.dockReadFailure,{endpointCategory,status:403,codes:[9109]});
    return true;
   });
   const log=captures.at(-1);
   assert.deepEqual(JSON.parse(log),{phase:"dock_read_request_failed",endpointCategory,status:403,codes:[9109]});
   for(const forbidden of [secret,ACCOUNT,zone,app,DOCK_WORKER,PRIVATE_DOCK_BACKEND])assert.ok(!log.includes(forbidden));
  }
  const before=captures.length;
  const api=client(secret,async()=>new Response(JSON.stringify({success:true,result:[]}),{status:200}));
  assert.deepEqual(await api("GET","/zones"),{success:true,result:[]});
  assert.equal(captures.length,before);
 }finally{console.error=old}
});


test("747 bookmark diagnostic checks both fixed GET endpoints with distinct credentials, never reports bookmark values",async()=>{
 const calls=[],receipts=[];
 const api=role=>async(method,path,body)=>{calls.push({role,method,path,body});return {result:{bookmark:"private-bookmark-"+role}}};
 const options={api:api("dock"),readApi:api("export"),report:receipt=>receipts.push(receipt)};
 assert.deepEqual(await verifyRelease747RecoveryBookmarks(options),{dock_auth:"verified",compatible_export:"verified"});
 assert.deepEqual(calls,[{role:"dock",method:"GET",path:"/accounts/"+ACCOUNT+"/d1/database/c63255cf-c589-4f6b-99c7-2d2e437566b5/time_travel/bookmark",body:undefined},{role:"export",method:"GET",path:"/accounts/"+ACCOUNT+"/d1/database/f962cc50-9cdb-4a20-a6ad-1b378c39f6ad/time_travel/bookmark",body:undefined}]);
 assert.equal(receipts.length,2);assert.doesNotMatch(JSON.stringify(receipts),/private-bookmark|c63255cf|f962cc50/);
});
test("747 bookmark diagnostic fails closed, distinguishes failed credential, and still checks the other GET",async()=>{
 for(const failed of ["dock_auth","compatible_export"]){
  for(const failure of ["request_failed","bookmark_missing"]){
   const receipts=[],calls=[];
   const api=role=>async()=>{calls.push(role);if(role===failed){if(failure==="request_failed")throw Error("secret raw path");return {result:{bookmark:" "}}}return {result:{bookmark:"private-bookmark"}}};
   await assert.rejects(verifyRelease747RecoveryBookmarks({api:api("dock_auth"),readApi:api("compatible_export"),report:v=>receipts.push(v)}),/release_747_recovery_bookmarks_unverified/);
   assert.deepEqual(calls,["dock_auth","compatible_export"]);assert.equal(receipts.find(v=>v.role===failed).outcome,failure);assert.doesNotMatch(JSON.stringify(receipts),/secret|private-bookmark/);
  }
 }
});

test("747 bookmark diagnostic requires exact pins, first owner attempt and distinct read credential",()=>{
 const sha="a".repeat(40),env={GITHUB_REPOSITORY:"adinosassist-stack/botswana-compliance-platform",GITHUB_REF:"refs/heads/main",GITHUB_ACTOR:"adinosassist-stack",GITHUB_TRIGGERING_ACTOR:"adinosassist-stack",GITHUB_RUN_ATTEMPT:"1",EXPECTED_SHA:sha,GITHUB_SHA:sha,AUTHORIZATION:BOOKMARK_DIAGNOSTIC_AUTH,CLOUDFLARE_ACCOUNT_ID:ACCOUNT,CLOUDFLARE_API_TOKEN:"dock-read",AI_EXPORT_STAGING_D1_READ_TOKEN:"export-read",DOCK_ROLLBACK_WORKSPACE_VERSION:"505956c3-5bb1-4094-9031-b8f716774601",DOCK_ROLLBACK_BACKEND_VERSION:"ddb3ecaa-6eeb-408c-8a6d-2f3d0fa36a9c",DOCK_STAGING_TESTER_EMAILS:"test@example.invalid"};
 assert.deepEqual(validateInputs(env),["test@example.invalid"]);
 for(const patch of [{GITHUB_RUN_ATTEMPT:"2"},{GITHUB_TRIGGERING_ACTOR:"thusico"},{AI_EXPORT_STAGING_D1_READ_TOKEN:""},{AI_EXPORT_STAGING_D1_READ_TOKEN:"dock-read"},{DOCK_ROLLBACK_BACKEND_VERSION:"11111111-1111-4111-8111-111111111111"}])assert.throws(()=>validateInputs({...env,...patch}));
});
