import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {generateKeyPairSync,sign} from "node:crypto";
import {readFileSync} from "node:fs";
import {mutateDocumentWindow,handleDocumentWindowControl,DOCUMENT_WINDOW_CONTROL_PATH} from "../cloudflare/src/general-ai-dock-staging-document-window-control.js";
const dbid="c63255cf-c589-4f6b-99c7-2d2e437566b5",origin="https://dock-staging.thebedesk.com";
function setup(){
 const sql=new DatabaseSync(":memory:");
 for(const path of ["cloudflare/schema/dock-hosted-staging-auth-candidate.sql","docs/audits/ai-budget-reservation-private-staging.sql","docs/audits/ai-usage-journal-private-staging.sql"])sql.exec(readFileSync(new URL("../"+path,import.meta.url),"utf8"));
 sql.prepare("INSERT INTO dock_staging_identity VALUES(1,?,'dock-hosted-staging')").run(dbid);
 const base="dock-fixture-"+"a".repeat(32),tenant=base+"-tenant",user=base+"-user";
 const other="dock-fixture-"+"b".repeat(32)+"-tenant";
 sql.prepare("INSERT INTO tenants VALUES(?,?)").run(other,"Preserve");
 sql.prepare("INSERT INTO app_state(tenant_id,version,state_json) VALUES(?,1,'{}')").run(other);
 const DB={prepare(query){return {bind(...params){return {query,params,first:async()=>sql.prepare(query).get(...params)}}}},
 async batch(stmts){sql.exec("BEGIN");try{const result=stmts.map(s=>({success:true,meta:sql.prepare(s.query).run(...s.params)}));sql.exec("COMMIT");return result}catch(e){sql.exec("ROLLBACK");throw e}}};
 const now=Date.now(),deadline=now+300000;
 const env={DB,APP_ENV:"staging",DOCK_STAGING_PROVIDER:"openai-document",DOCK_STAGING_ADMISSION_ENABLED:"true",
  DOCK_STAGING_WORKSPACE_ORIGIN:origin,DOCK_RESEARCH_FIXTURE_TENANT_ID:tenant,DOCK_RESEARCH_FIXTURE_USER_ID:user,
  DOCK_DOCUMENT_WINDOW_DEADLINE:String(deadline),DOCK_DOCUMENT_WINDOW_CONTROL:"c".repeat(64),
  DOCK_DOCUMENT_WINDOW_SESSION_HASH:"d".repeat(64),DOCK_DOCUMENT_WINDOW_CSRF:"e".repeat(64)};
 return {sql,env,base,tenant,user,other,now,deadline};
}
test("native document window creates a new disposable owner, caps two reservations, revokes rekeyed session, and preserves the baseline",async()=>{
 const {sql,env,base,tenant,other,now,deadline}=setup();
 try{
  assert.deepEqual(await mutateDocumentWindow(env,"create",now),{ok:true});
  const session=sql.prepare("SELECT * FROM sessions").get();
  assert.equal(session.public_id,base+"-session");
  assert.equal(Date.parse(session.expires_at.replace(" ","T")+"Z"),Math.floor(deadline/1000)*1000);
  assert.equal(sql.prepare("SELECT limit_micro_usd FROM ai_monthly_budget WHERE tenant_id=?").get(tenant).limit_micro_usd,200000);
  const reserve=sql.prepare("INSERT INTO ai_budget_reservation(tenant_id,period,request_id,amount_micro_usd) VALUES(?,strftime('%Y-%m','now'),?,100000)");
  reserve.run(tenant,"first");reserve.run(tenant,"second");assert.throws(()=>reserve.run(tenant,"third"),/ai_budget_exceeded/);
  await assert.rejects(mutateDocumentWindow(env,"create",now),/create_denied/);
  await assert.rejects(mutateDocumentWindow(env,"cleanup",deadline),/not_revoked/);
  sql.prepare("UPDATE sessions SET token_hash=?").run("f".repeat(64));
  await mutateDocumentWindow(env,"revoke",deadline);
  assert.equal((await mutateDocumentWindow(env,"status",deadline)).sessions,0);
  await assert.rejects(mutateDocumentWindow(env,"cleanup",now),/not_revoked/);
  await mutateDocumentWindow(env,"cleanup",deadline);
  await mutateDocumentWindow(env,"cleanup",deadline);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM tenants").get().n,1);
  assert.equal(sql.prepare("SELECT tenant_id FROM app_state").get().tenant_id,other);
  assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{sql.close()}
});
test("wrong profile, expired control, conflicting scope or failed native batch cannot mutate staging",async()=>{
 const {sql,env,tenant,now,deadline}=setup();
 try{
  for(const patch of [{APP_ENV:"production"},{DOCK_STAGING_PROVIDER:"workers-ai"},{DOCK_RESEARCH_FIXTURE_USER_ID:"wrong"},{DOCK_DOCUMENT_WINDOW_CONTROL:undefined}])
   await assert.rejects(mutateDocumentWindow({...env,...patch},"create",now),/scope/);
  await assert.rejects(mutateDocumentWindow(env,"create",deadline),/create_denied/);
  await assert.rejects(mutateDocumentWindow(env,"status",deadline+900001),/scope/);
  sql.exec("CREATE TRIGGER fail_budget BEFORE INSERT ON ai_monthly_budget BEGIN SELECT RAISE(ABORT,'failure'); END");
  await assert.rejects(mutateDocumentWindow(env,"create",now),/failure/);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM tenants WHERE id=?").get(tenant).n,0);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM sessions").get().n,0);
  sql.exec("UPDATE dock_staging_identity SET database_id='wrong'");
  await assert.rejects(mutateDocumentWindow(env,"create",now),/database_identity/);
 }finally{sql.close()}
});
test("machine route is not authorized by control secret alone",async()=>{
 const {sql,env}=setup();
 try{
  const request=new Request(origin+DOCUMENT_WINDOW_CONTROL_PATH,{method:"POST",headers:{origin,"x-dock-rehearsal-action":"create","x-dock-rehearsal-control":env.DOCK_DOCUMENT_WINDOW_CONTROL}});
  assert.equal((await handleDocumentWindowControl(request,env)).status,404);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM sessions").get().n,0);
 }finally{sql.close()}
});

test("signed HTTP machine control accepts an empty POST stream, preserves Access verification and rejects every nonempty body",async()=>{
 const {sql,env,tenant,deadline}=setup();
 const issuer="https://test.cloudflareaccess.com",aud="a".repeat(64);
 Object.assign(env,{DOCK_STAGING_ACCESS_TEAM_ORIGIN:issuer,DOCK_STAGING_ACCESS_AUD:aud});
 const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
 const jwk={...publicKey.export({format:"jwk"}),alg:"RS256",use:"sig",kid:"test-key"};
 const enc=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
 const jwt=(overrides={})=>{const payload=enc({alg:"RS256",kid:jwk.kid})+"."+enc({iss:issuer,aud:[aud],sub:"",common_name:"test-machine.access",exp:Math.floor(Date.now()/1000)+1000,...overrides});return payload+"."+sign("RSA-SHA256",Buffer.from(payload),privateKey).toString("base64url")};
 const events=[];
 const fetchImpl=async url=>{assert.equal(url,issuer+"/cdn-cgi/access/certs");return Response.json({keys:[jwk]})};
 const call=(action,body,token=jwt(),extra={})=>handleDocumentWindowControl(new Request(origin+DOCUMENT_WINDOW_CONTROL_PATH,{method:"POST",headers:{origin,"x-dock-rehearsal-action":action,"x-dock-rehearsal-control":env.DOCK_DOCUMENT_WINDOW_CONTROL,"cf-access-jwt-assertion":token,...extra},body}),env,{fetchImpl,report:e=>events.push(e)});
 try{
  // HTTP transports can present a zero-byte POST as a non-null body stream.
  let response=await call("create","");
  assert.equal(response.status,200);assert.deepEqual(await response.json(),{ok:true});
  response=await call("status",undefined);
  assert.equal(response.status,200);assert.equal((await response.json()).sessions,1);
  for(const body of ["x","{}"," "])assert.equal((await call("revoke",body)).status,404);
  assert.equal((await call("revoke","",jwt({aud:["other"]}))).status,404);
  assert.equal((await call("revoke","",jwt(),{"x-dock-rehearsal-control":"f".repeat(64)})).status,404);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM sessions WHERE tenant_id=?").get(tenant).n,1);
  assert.equal((await call("revoke","")).status,200);
  assert.equal((await call("status",undefined)).status,200);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM sessions WHERE tenant_id=?").get(tenant).n,0);
  assert.ok(events.some(e=>e.outcome==="body_rejected"));assert.ok(events.some(e=>e.outcome==="access_assertion_rejected"));
  assert.doesNotMatch(JSON.stringify(events),/test-machine|test-key|\.cloudflareaccess\.com|[a-f0-9]{64}/);
 }finally{sql.close()}
});


test("Access-verified export storage actions relay only fixed operations through STAGING_AI",async()=>{
 const {sql,env}=setup(),issuer="https://test.cloudflareaccess.com",aud="a".repeat(64);
 Object.assign(env,{DOCK_STAGING_ACCESS_TEAM_ORIGIN:issuer,DOCK_STAGING_ACCESS_AUD:aud});
 const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048}),jwk={...publicKey.export({format:"jwk"}),alg:"RS256",use:"sig",kid:"relay-key"};
 const enc=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
 const payload=enc({alg:"RS256",kid:jwk.kid})+"."+enc({iss:issuer,aud:[aud],sub:"test-machine",exp:Math.floor(Date.now()/1000)+600});
 const token=payload+"."+sign("RSA-SHA256",Buffer.from(payload),privateKey).toString("base64url");
 let relayed;
 env.STAGING_AI={async fetch(request){relayed=request;return Response.json({ok:true,objects:0,erasureFences:0,counts:{a:0,b:0,c:0}})}};
 const fetchImpl=async url=>{assert.equal(url,issuer+"/cdn-cgi/access/certs");return Response.json({keys:[jwk]})};
 const request=new Request(origin+DOCUMENT_WINDOW_CONTROL_PATH,{method:"POST",headers:{origin,
  "x-dock-rehearsal-action":"export_inventory","x-dock-rehearsal-control":env.DOCK_DOCUMENT_WINDOW_CONTROL,
  "cf-access-jwt-assertion":token}});
 try{
  const response=await handleDocumentWindowControl(request,env,{fetchImpl});
  assert.equal(response.status,200);
  assert.equal(relayed.url,"https://ai-staging.thebedesk.com/dock-staging/export-storage-control");
  assert.equal(relayed.headers.get("x-dock-rehearsal-action"),"export_inventory");
  assert.equal(relayed.headers.get("cf-access-jwt-assertion"),token);
  assert.equal(await relayed.text(),"");
 }finally{sql.close()}
});
