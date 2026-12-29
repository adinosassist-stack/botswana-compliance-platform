import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {generateKeyPairSync,sign} from "node:crypto";
import {readFileSync} from "node:fs";
import {mutateVoiceWindow,handleVoiceWindowControl,VOICE_WINDOW_CONTROL_PATH} from "../cloudflare/src/general-ai-dock-staging-voice-window-control.js";
import {runNativeDockVoiceWindow,createNativeVoiceControlClient} from "../scripts/run-dock-voice-window.mjs";
import worker from "../cloudflare/src/general-ai-dock-workspace-staging-worker.js";
const origin="https://dock-staging.thebedesk.com",issuer="https://test.cloudflareaccess.com",aud="a".repeat(64);
function setup(){
 const sql=new DatabaseSync(":memory:");
 for(const name of ["dock-hosted-staging-auth-candidate.sql","dock-staging-voice-audit.sql"])sql.exec(readFileSync(new URL("../cloudflare/schema/"+name,import.meta.url),"utf8"));
 sql.exec("INSERT INTO dock_staging_identity VALUES(1,'c63255cf-c589-4f6b-99c7-2d2e437566b5','dock-hosted-staging')");
 const base="dock-fixture-"+"a".repeat(32),other="dock-fixture-"+"b".repeat(32)+"-tenant";
 sql.prepare("INSERT INTO tenants VALUES(?,?)").run(other,"Preserve");
 const DB={prepare(query){return {bind(...args){return {query,args,first:async()=>sql.prepare(query).get(...args)}}}},
  async batch(stmts){sql.exec("BEGIN");try{for(const s of stmts)sql.prepare(s.query).run(...s.args);sql.exec("COMMIT");return stmts.map(()=>({success:true}))}catch(e){sql.exec("ROLLBACK");throw e}}};
 const now=Date.now(),deadline=now+240000;
 const env={DB,APP_ENV:"staging",DOCK_STAGING_WORKSPACE_ORIGIN:origin,DOCK_STAGING_ADMISSION_ENABLED:"true",
  THEBE_LIVE_VOICE_ENABLED:"true",DOCK_VOICE_WINDOW_NATIVE:"true",DOCK_STAGING_VOICE_WINDOW_DEADLINE:String(deadline),
  DOCK_RESEARCH_FIXTURE_TENANT_ID:base+"-tenant",DOCK_RESEARCH_FIXTURE_USER_ID:base+"-user",
  DOCK_VOICE_WINDOW_CONTROL:"c".repeat(64),DOCK_VOICE_WINDOW_SESSION_HASH:"d".repeat(64),DOCK_VOICE_WINDOW_CSRF:"e".repeat(64),
  DOCK_STAGING_ACCESS_TEAM_ORIGIN:issuer,DOCK_STAGING_ACCESS_AUD:aud};
 return {sql,env,now,deadline,other};
}
test("native voice fixture expires, revokes rekeyed session, cleans audit and preserves other tenant",async()=>{
 const {sql,env,now,deadline,other}=setup();
 try{
  await mutateVoiceWindow(env,"absent",now);await mutateVoiceWindow(env,"create",now);
  await assert.rejects(mutateVoiceWindow(env,"create",now),/fixture_cleanup_unconfirmed/);
  assert.equal(sql.prepare("SELECT unixepoch(expires_at) AS n FROM sessions").get().n,Math.floor(deadline/1000));
  sql.prepare("UPDATE sessions SET token_hash=?").run("f".repeat(64));
  sql.prepare("INSERT INTO audit_events(tenant_id,actor_user_id,event_type,entity_type,event_data) VALUES(?,?,'started','thebe_live_session','{}')").run(env.DOCK_RESEARCH_FIXTURE_TENANT_ID,env.DOCK_RESEARCH_FIXTURE_USER_ID);
  await assert.rejects(mutateVoiceWindow(env,"cleanup",now),/not_expired/);
  await mutateVoiceWindow(env,"revoke",deadline);await mutateVoiceWindow(env,"cleanup",deadline);
  await mutateVoiceWindow(env,"absent",deadline);
  assert.deepEqual(sql.prepare("SELECT id FROM tenants").all().map(x=>x.id),[other]);
  assert.equal(sql.prepare("SELECT count(*) n FROM audit_events").get().n,0);
  await assert.rejects(mutateVoiceWindow(env,"create",deadline),/expired/);
  await assert.rejects(mutateVoiceWindow(env,"cleanup",deadline+900001),/scope/);
 }finally{sql.close()}
});
test("scope and database marker failures are nonmutating",async()=>{
 const {sql,env,now}=setup();try{
  for(const patch of [{APP_ENV:"production"},{DOCK_VOICE_WINDOW_NATIVE:"false"},{DOCK_RESEARCH_FIXTURE_USER_ID:"real"},{DOCK_VOICE_WINDOW_CONTROL:undefined},{DOCK_STAGING_VOICE_WINDOW_DEADLINE:String(now+300001)}])
   await assert.rejects(mutateVoiceWindow({...env,...patch},"create",now),/scope/);
  sql.exec("UPDATE dock_staging_identity SET database_id='wrong'");
  await assert.rejects(mutateVoiceWindow(env,"create",now),/database_identity/);
  assert.equal(sql.prepare("SELECT count(*) n FROM sessions").get().n,0);
 }finally{sql.close()}
});
test("machine route rejects missing, human, wrong audience, wrong control and nonempty body; accepts signed service assertion",async()=>{
 const {sql,env}=setup();
 const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
 const jwk={...publicKey.export({format:"jwk"}),alg:"RS256",use:"sig",kid:"test-key"};
 const enc=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
 const jwt=(overrides={})=>{const p=enc({alg:"RS256",kid:jwk.kid})+"."+enc({iss:issuer,aud:[aud],common_name:"test-machine.access",exp:Math.floor(Date.now()/1000)+300,...overrides});return p+"."+sign("RSA-SHA256",Buffer.from(p),privateKey).toString("base64url")};
 const fetchImpl=async url=>{assert.equal(url,issuer+"/cdn-cgi/access/certs");return Response.json({keys:[jwk]})};
 const call=(token=jwt(),body="",key=env.DOCK_VOICE_WINDOW_CONTROL,scopeEnv=env)=>handleVoiceWindowControl(new Request(origin+VOICE_WINDOW_CONTROL_PATH,{method:"POST",headers:{origin,"x-dock-rehearsal-action":"create","x-dock-rehearsal-control":key,"cf-access-jwt-assertion":token},body}),scopeEnv,{fetchImpl});
 try{
  for(const result of [await call(""),await call(jwt({common_name:null,email:"human@example.invalid"})),await call(jwt({aud:["wrong"]})),await call(jwt(),"x"),await call(jwt(),"","f".repeat(64))])assert.equal(result.status,404);
  const header="x-dock-voice-control-result";
  for(const response of [await call(""),await call(jwt({common_name:null,email:"human@example.invalid"})),await call(jwt({aud:["wrong"]})),await call(jwt(),"","f".repeat(64))])
   assert.equal(response.headers.get(header),null);
  const invalidScope=await call(jwt(),"",env.DOCK_VOICE_WINDOW_CONTROL,{...env,DOCK_VOICE_WINDOW_NATIVE:"false"});
  assert.equal(invalidScope.status,404);assert.equal(invalidScope.headers.get(header),"scope_rejected");
  const bodyDenied=await call(jwt(),"x");assert.equal(bodyDenied.headers.get(header),"body_rejected");
  sql.exec("UPDATE dock_staging_identity SET database_id='wrong'");
  const badDb=await call();assert.equal(badDb.status,409);assert.equal(badDb.headers.get(header),"database_identity_unqualified");
  sql.exec("UPDATE dock_staging_identity SET database_id='c63255cf-c589-4f6b-99c7-2d2e437566b5'");
  const secretError=await call(jwt(),"",env.DOCK_VOICE_WINDOW_CONTROL,{...env,DB:{...env.DB,prepare(){throw Error("synthetic private SQL error")}}});
  assert.equal(secretError.headers.get(header),"mutation_unverified");assert.equal(await secretError.text(),"");
  assert.equal(sql.prepare("SELECT count(*) n FROM sessions").get().n,0);
  assert.equal((await call()).status,200);
  assert.equal((await call()).status,409);
 }finally{sql.close()}
});
test("expired workspace denies human routes and default-off machine route",async()=>{
 const {sql,env}=setup();
 try{
  const expired={...env,DOCK_STAGING_VOICE_WINDOW_DEADLINE:String(Date.now()-1)};
  assert.equal((await worker.fetch(new Request(origin+"/app/"),expired)).status,404);
  assert.equal((await worker.fetch(new Request(origin+VOICE_WINDOW_CONTROL_PATH,{method:"POST"}),expired)).status,404);
 }finally{sql.close()}
});
function runner(fail){
 const seen=[];let now=1800000000000;const deadline=now+300000;
 const record=(x,result)=>{seen.push(x);if(fail===x)throw Error(x);return result};
 const options={deadline,now:()=>now,wait:async(ms,_,opt)=>{now+=ms;record(opt?"window":"drain")},
  control:async action=>record(action),activate:async()=>record("activate",{workspace:"w"}),verifyActive:async()=>record("verify"),
  restore:async()=>record("restore"),verifyRestored:async()=>record("rollback-readback"),report:()=>record("open")};
 return {seen,options};
}
test("native runner cleans while control is reachable, then restores",async()=>{
 const {seen,options}=runner();assert.equal((await runNativeDockVoiceWindow(options)).rollbackVerified,true);
 assert.deepEqual(seen,["activate","verify","absent","create","open","window","revoke","drain","cleanup","absent","restore","rollback-readback"]);
});
test("ambiguous create cleans; failed cleanup still restores and fails; failed activation does not mutate",async()=>{
 for(const fail of ["create","cleanup","activate","revoke","window"]){
  const {seen,options}=runner(fail);await assert.rejects(runNativeDockVoiceWindow(options));
  assert.deepEqual(seen.slice(-2),["restore","rollback-readback"]);
  if(fail==="activate")assert(!seen.includes("create"));
  else assert(seen.includes("cleanup"));
 }
});
test("control client restricts actions and never follows redirects",async()=>{
 const calls=[];
 const control=createNativeVoiceControlClient({serviceAuth:{clientId:"synthetic-id",clientSecret:"synthetic-secret"},controlToken:"a".repeat(64),
  fetchImpl:async(url,opts)=>{calls.push({url,redirect:opts.redirect,method:opts.method});return Response.json({ok:true})}});
 await assert.rejects(control("delete"));await control("absent");
 assert.deepEqual(calls,[{url:origin+VOICE_WINDOW_CONTROL_PATH,redirect:"manual",method:"POST"}]);
});

test("control client diagnoses only fixed status and allowlisted outcomes, never response content",async()=>{
 const header="x-dock-voice-control-result";
 const cases=[
  [()=>new Response(null,{status:302,headers:{location:"https://example.invalid/private"}}),"access_redirect"],
  [()=>new Response(null,{status:403}),"access_denied"],
  [()=>new Response(null,{status:404}),"access_or_control_rejected"],
  [()=>new Response(null,{status:404,headers:{[header]:"scope_rejected"}}),"scope_rejected"],
  [()=>new Response(null,{status:409,headers:{[header]:"database_identity_unqualified"}}),"database_identity_unqualified"],
  [()=>new Response("private response",{status:409,headers:{[header]:"private token"}}),"mutation_unverified"],
  [()=>new Response(null,{status:503}),"upstream_unavailable"],
  [()=>new Response("private response",{status:200}),"invalid_success_response"],
  [()=>{throw Error("private network detail")},"transport_unverified"],
 ];
 for(const [response,expected] of cases){
  const control=createNativeVoiceControlClient({serviceAuth:{clientId:"synthetic-id",clientSecret:"synthetic-secret"},controlToken:"a".repeat(64),fetchImpl:async()=>response()});
  await assert.rejects(control("absent"),error=>error.message==="voice_control_absent_unverified:"+expected);
 }
});

test("native Vendor window uses the bound synthetic session store while voice remains disabled", async () => {
 const {sql,env,now,deadline,other}=setup();
 const vendor={...env,THEBE_LIVE_VOICE_ENABLED:"false",DOCK_VOICE_WINDOW_NATIVE:"false",
  DOCK_STAGING_VOICE_WINDOW_DEADLINE:undefined,DOCK_VENDOR_REHEARSAL_ENABLED:"true",
  DOCK_VENDOR_WINDOW_NATIVE:"true",DOCK_VENDOR_REHEARSAL_DEADLINE:String(deadline)};
 try {
  await mutateVoiceWindow(vendor,"absent",now);
  await mutateVoiceWindow(vendor,"create",now);
  assert.equal(sql.prepare("SELECT count(*) n FROM sessions").get().n,1);
  await assert.rejects(mutateVoiceWindow({...vendor,THEBE_LIVE_VOICE_ENABLED:"true"},"create",now),/scope/);
  await assert.rejects(mutateVoiceWindow({...vendor,DOCK_VENDOR_WINDOW_NATIVE:"false"},"create",now),/scope/);
  await assert.rejects(mutateVoiceWindow(vendor,"cleanup",now),/not_expired/);
  assert.equal((await worker.fetch(new Request(origin+"/app/"),{...vendor,DOCK_VENDOR_REHEARSAL_DEADLINE:String(Date.now()-1)})).status,404);
  await mutateVoiceWindow(vendor,"revoke",deadline);
  await mutateVoiceWindow(vendor,"cleanup",deadline);
  await mutateVoiceWindow(vendor,"absent",deadline);
  assert.deepEqual(sql.prepare("SELECT id FROM tenants").all().map(x=>x.id),[other]);
 } finally {sql.close()}
});
