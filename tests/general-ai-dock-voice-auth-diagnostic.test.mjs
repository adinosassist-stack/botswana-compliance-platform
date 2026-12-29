import {test} from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {createAccessProtectedGateway} from "../server/quotation-commercial-staging-gateway.mjs";
import {handleVoiceWindowControl,VOICE_WINDOW_CONTROL_PATH} from "../cloudflare/src/general-ai-dock-staging-voice-window-control.js";

const origin="https://dock-staging.thebedesk.com",issuer="https://test.cloudflareaccess.com",aud="a".repeat(64);
const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
const jwk={...publicKey.export({format:"jwk"}),alg:"RS256",use:"sig",kid:"test-only"};
const enc=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
function jwt(overrides={}){
 const payload=enc({alg:"RS256",kid:jwk.kid})+"."+enc({
  iss:issuer,aud:[aud],common_name:"synthetic-service.access",
  exp:Math.floor(Date.now()/1000)+300,...overrides});
 return payload+"."+sign("RSA-SHA256",Buffer.from(payload),privateKey).toString("base64url");
}
const keys=async()=>Response.json({keys:[jwk]});
function request(token,control="c".repeat(64),action="absent"){
 return new Request(origin+VOICE_WINDOW_CONTROL_PATH,{method:"POST",headers:{
  origin,"x-dock-rehearsal-action":action,"x-dock-rehearsal-control":control,
  "cf-access-jwt-assertion":token}});
}
function environment(){
 const prefix="dock-fixture-"+"a".repeat(32);
 return {APP_ENV:"staging",DOCK_STAGING_WORKSPACE_ORIGIN:origin,
  DOCK_STAGING_ADMISSION_ENABLED:"true",THEBE_LIVE_VOICE_ENABLED:"true",
  DOCK_VOICE_WINDOW_NATIVE:"true",DOCK_STAGING_VOICE_WINDOW_DEADLINE:String(Date.now()+240000),
  DOCK_RESEARCH_FIXTURE_TENANT_ID:prefix+"-tenant",DOCK_RESEARCH_FIXTURE_USER_ID:prefix+"-user",
  DOCK_VOICE_WINDOW_CONTROL:"c".repeat(64),DOCK_VOICE_WINDOW_SESSION_HASH:"d".repeat(64),
  DOCK_VOICE_WINDOW_CSRF:"e".repeat(64),DOCK_STAGING_ACCESS_AUD:aud,
  DOCK_STAGING_ACCESS_TEAM_ORIGIN:issuer,
  DB:{prepare(){throw Error("No database access permitted in rejection tests")}}};
}
test("shared gateway retains identical denial response and emits a fixed private reason only when configured",async()=>{
 const seen=[];
 const options={workspaceOrigin:origin,teamOrigin:issuer,audience:aud,fetchImpl:keys,
  authorizeIdentity:claims=>!!claims.common_name&&!claims.email,
  forward:async()=>Response.json({ok:true})};
 const baseline=createAccessProtectedGateway(options);
 const diagnostic=createAccessProtectedGateway({...options,onDenied:code=>seen.push(code)});
 const cases=[
  ["","assertion_missing"],["invalid.jwt","assertion_invalid"],
  [jwt({aud:["wrong"]}),"claims_rejected"],
  [jwt({common_name:null,email:"synthetic@example.invalid"}),"identity_rejected"],
  [jwt().split(".").slice(0,2).join(".")+".AAAA","signature_rejected"]];
 for(const [token,reason] of cases){
  const normal=await baseline.fetch(request(token)),observed=await diagnostic.fetch(request(token));
  assert.equal(observed.status,404);
  assert.deepEqual([...observed.headers],[...normal.headers]);
  assert.equal(await observed.text(),await normal.text());
  assert.equal(seen.at(-1),reason);
 }
 assert.equal(seen.length,cases.length);
 assert.equal((await diagnostic.fetch(request(jwt()))).status,200);
 assert.equal(seen.length,cases.length);
 const noKeys=createAccessProtectedGateway({...options,fetchImpl:async()=>{throw Error("sensitive detail")},onDenied:code=>seen.push(code)});
 assert.equal((await noKeys.fetch(request(jwt()))).status,404);
 assert.equal(seen.at(-1),"key_verification_unavailable");
 const brokenReporter=createAccessProtectedGateway({...options,onDenied:()=>{throw Error("reporter failure")}});
 assert.equal((await brokenReporter.fetch(request(""))).status,404);
});
test("voice-only absence diagnostics never disclose details to the caller or touch the database",async()=>{
 const env=environment(),seen=[];
 const opts={fetchImpl:keys,reportDiagnostic:code=>seen.push(code)};
 const r1=await handleVoiceWindowControl(request(jwt(),"f".repeat(64)),env,opts);
 assert.equal(r1.status,404);assert.equal(await r1.text(),"");
 assert.equal(r1.headers.get("x-dock-voice-control-result"),null);
 assert.deepEqual(seen,["control_secret_rejected"]);
 const r2=await handleVoiceWindowControl(request(jwt({common_name:null,email:"synthetic@example.invalid"})),env,opts);
 assert.equal(r2.status,404);assert.equal(r2.headers.get("x-dock-voice-control-result"),null);
 assert.deepEqual(seen,["control_secret_rejected","machine_identity_rejected"]);
 const r3=await handleVoiceWindowControl(request(""),env,opts);
 assert.equal(r3.status,404);assert.equal(r3.headers.get("x-dock-voice-control-result"),null);
 assert.equal(seen.at(-1),"assertion_missing");
 const before=seen.length;
 for(const patch of [
  {APP_ENV:"production"},{DOCK_VOICE_WINDOW_NATIVE:"false"},
  {DOCK_VENDOR_REHEARSAL_ENABLED:"true"},{DOCK_STAGING_VOICE_WINDOW_DEADLINE:String(Date.now()-1)}
 ]){
  const result=await handleVoiceWindowControl(request(jwt(),"f".repeat(64)),{...env,...patch},opts);
  assert.equal(result.status,404);
 }
 for(const action of ["revoke","cleanup"])
  assert.equal((await handleVoiceWindowControl(request(jwt(),"f".repeat(64),action),env,opts)).status,404);
 assert.equal(seen.length,before);
 assert.equal((await handleVoiceWindowControl(request(jwt(),"f".repeat(64)),env,{...opts,reportDiagnostic:()=>{throw Error("reporter failure")}})).status,404);
});

test("default diagnostic logs one fixed code per isolate/window, without values",async()=>{
 const env=environment(),seen=[],original=console.warn;
 console.warn=(...args)=>seen.push(args);
 try{
  for(let i=0;i<2;i++)
   assert.equal((await handleVoiceWindowControl(request(jwt(),"f".repeat(64)),env,{fetchImpl:keys})).status,404);
  assert.deepEqual(seen,[["dock_native_voice_auth_diagnostic:control_secret_rejected"]]);
  assert.equal((await handleVoiceWindowControl(request(jwt({aud:["secret-wrong-audience"]})),env,{fetchImpl:keys})).status,404);
  assert.deepEqual(seen[1],["dock_native_voice_auth_diagnostic:claims_rejected"]);
  for(let i=0;i<2;i++)
   assert.equal((await handleVoiceWindowControl(request(jwt(),"f".repeat(64),"create"),env,{fetchImpl:keys})).status,404);
  assert.deepEqual(seen[2],["dock_native_voice_auth_diagnostic:create_control_secret_rejected"]);
  const next={...env,DOCK_STAGING_VOICE_WINDOW_DEADLINE:String(Number(env.DOCK_STAGING_VOICE_WINDOW_DEADLINE)+1)};
  assert.equal((await handleVoiceWindowControl(request(jwt(),"f".repeat(64)),next,{fetchImpl:keys})).status,404);
  assert.equal(seen.length,4);
 }finally{console.warn=original}
});

test("create authentication rejection is distinguished without disclosing a reason or attempting a mutation",async()=>{
 const env=environment(),seen=[];let dbAccess=0;
 env.DB={prepare(){dbAccess++;throw Error("not allowed")}};
 const opts={fetchImpl:keys,reportDiagnostic:code=>seen.push(code)};
 const cases=[
  [request(jwt(),"f".repeat(64),"create"),"create_control_secret_rejected"],
  [request("","c".repeat(64),"create"),"create_assertion_missing"],
  [request(jwt({aud:["wrong"]}),"c".repeat(64),"create"),"create_claims_rejected"],
  [request(jwt({common_name:null,email:"synthetic@example.invalid"}),"c".repeat(64),"create"),"create_machine_identity_rejected"],
  [request(jwt().split(".").slice(0,2).join(".")+".AAAA","c".repeat(64),"create"),"create_signature_rejected"]
 ];
 for(const [req,reason] of cases){
  const result=await handleVoiceWindowControl(req,env,opts);
  assert.equal(result.status,404);
  assert.equal(result.headers.get("x-dock-voice-control-result"),null);
  assert.equal(seen.at(-1),reason);
  assert(!String(await result.text()).includes(reason));
 }
 const keyFailure=await handleVoiceWindowControl(request(jwt(),"c".repeat(64),"create"),env,{...opts,fetchImpl:async()=>{throw Error("private diagnostic detail")}});
 assert.equal(keyFailure.status,404);assert.equal(seen.at(-1),"create_key_verification_unavailable");
 assert.equal(dbAccess,0);
 assert.equal(seen.filter(code=>code==="create_control_received").length,cases.length);
 assert.equal(seen.filter(code=>code==="create_control_authenticated").length,0);
 assert.equal(seen.filter(code=>code==="create_result_confirmed").length,0);
 assert.equal(seen.length,2*cases.length+1);
 const before=seen.length;
 for(const patch of [
  {APP_ENV:"production"},{DOCK_VOICE_WINDOW_NATIVE:"false"},
  {DOCK_VENDOR_REHEARSAL_ENABLED:"true"},{DOCK_STAGING_VOICE_WINDOW_DEADLINE:String(Date.now()-1)}
 ]){
  const result=await handleVoiceWindowControl(request(jwt(),"f".repeat(64),"create"),{...env,...patch},opts);
  assert.equal(result.status,404);
 }
 assert.equal(seen.length,before);assert.equal(dbAccess,0);
});

test("successful create emits bounded checkpoints and commits exactly one synthetic fixture",async()=>{
 const env=environment(),seen=[],sql=new DatabaseSync(":memory:");
 try{
  for(const name of ["dock-hosted-staging-auth-candidate.sql","dock-staging-voice-audit.sql"])
   sql.exec(readFileSync(new URL("../cloudflare/schema/"+name,import.meta.url),"utf8"));
  sql.exec("INSERT INTO dock_staging_identity VALUES(1,'c63255cf-c589-4f6b-99c7-2d2e437566b5','dock-hosted-staging')");
  const unrelated="dock-fixture-"+"b".repeat(32)+"-tenant";
  sql.prepare("INSERT INTO tenants VALUES(?,?)").run(unrelated,"Preserve");
  let batches=0;
  env.DB={prepare(query){return {bind(...args){return {query,args,first:async()=>sql.prepare(query).get(...args)}}}},
   async batch(stmts){batches++;sql.exec("BEGIN");try{for(const s of stmts)sql.prepare(s.query).run(...s.args);sql.exec("COMMIT");return stmts.map(()=>({success:true}))}catch(e){sql.exec("ROLLBACK");throw e}}};
  const options={fetchImpl:keys,reportDiagnostic:code=>seen.push(code)};
  const result=await handleVoiceWindowControl(request(jwt(),"c".repeat(64),"create"),env,options);
  assert.equal(result.status,200);assert.deepEqual(await result.json(),{ok:true});
  assert.deepEqual(seen,["create_control_received","create_control_authenticated","create_result_confirmed"]);
  assert.equal(batches,1);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM sessions WHERE tenant_id=?").get(env.DOCK_RESEARCH_FIXTURE_TENANT_ID).n,1);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM tenants WHERE id=?").get(unrelated).n,1);
  seen.length=0;
  const duplicate=await handleVoiceWindowControl(request(jwt(),"c".repeat(64),"create"),env,options);
  assert.equal(duplicate.status,409);assert.equal(batches,1);
  assert.deepEqual(seen,["create_control_received","create_control_authenticated"]);
 }finally{sql.close()}
});
