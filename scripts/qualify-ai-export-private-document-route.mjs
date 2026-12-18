/** Protected remote-binding route integration. No deployed Worker, external ingress,
 * production credential or customer data. Live mode uses a separately authorized
 * staging OpenAI key and a two-request local atomic budget. The actual staging
 * backend and relay execute with local synthetic authentication and real D1/R2.
 */
import assert from "node:assert/strict";
import {createHmac,randomBytes} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {PDFDocument} from "pdf-lib";
import backend from "../cloudflare/src/ai-export-staging-dock-backend.js";
import {verifyDockResearchFixture} from "../cloudflare/src/general-ai-staging-entry.js";
import {relayStagingDockResearch} from "../cloudflare/src/general-ai-dock-staging-relay.js";
const backendOrigin="https://ai-staging.thebedesk.com";
const workspaceOrigin="https://dock-staging.thebedesk.com";
const database="ee6ddc6b-9de7-43f5-97e8-39442f1d1135";
const bucket="bw-ai-exports-staging";
const draft={documentType:"proposal",title:"Delivery proposal",recipient:"",date:"",subject:"",language:"en",blocks:[{type:"paragraph",text:"Delivery for P4,500."}],references:[]};
const revised={...draft,blocks:[{type:"paragraph",text:"Example Test Trading delivers for P5,200."}]};
export async function qualifyPrivateDocumentRoute({db,objects,observeDraft,observeExport,observeObject,liveProvider=false,modelKey}={}){
 const live=liveProvider===true;
 if(live)assert.ok(typeof modelKey==="string"&&modelKey.trim().length>20,"existing staging model credential required");
 else assert.equal(modelKey,undefined,"model key requires explicit live mode");
 for(const callback of [observeDraft,observeExport,observeObject])assert.equal(typeof callback,"function");
 const suffix=randomBytes(16).toString("hex"),tenantId="dock-fixture-"+suffix+"-tenant",userId="dock-fixture-"+suffix+"-user";
 const token=randomBytes(32).toString("hex"),csrf=randomBytes(32).toString("hex"),secret=randomBytes(32).toString("hex");
 const sqlite=new DatabaseSync(":memory:");
 sqlite.exec("CREATE TABLE users(id TEXT,email TEXT,session_generation INTEGER);CREATE TABLE memberships(user_id TEXT,tenant_id TEXT,role TEXT,status TEXT);CREATE TABLE sessions(token_hash TEXT,user_id TEXT,tenant_id TEXT,csrf_token TEXT,session_generation INTEGER,expires_at TEXT)");
 sqlite.prepare("INSERT INTO users VALUES(?,?,1)").run(userId,"dock-fixture-"+suffix+"@dock.invalid");
 sqlite.prepare("INSERT INTO memberships VALUES(?,?,'owner','active')").run(userId,tenantId);
 sqlite.prepare("INSERT INTO sessions VALUES(?,?,?,?,1,datetime('now','+10 minutes'))").run(createHmac("sha256",secret).update(token).digest("hex"),userId,tenantId,csrf);
 const authDb={prepare(sql){const stmt=sqlite.prepare(sql);return {bind(...params){return {
  async first(){return stmt.get(...params)??null},
  async run(){return {success:true,meta:{changes:stmt.run(...params).changes}}}
 }}}}};
 // Real reviewed atomic budget/journal schema, isolated in-memory, never a production DB.
 if(live){
  for(const name of ["ai-budget-reservation","ai-usage-journal"])sqlite.exec(readFileSync(new URL("../docs/audits/"+name+"-private-staging.sql",import.meta.url),"utf8"));
  sqlite.prepare("INSERT INTO ai_monthly_budget(tenant_id,period,limit_micro_usd) VALUES(?,strftime('%Y-%m','now'),200000)").run(tenantId);
 }
 let modelCalls=0,rowsObserved=0,exportObserved=false,objectObserved=false;
 // Private rehearsal-only diagnostic: never copy upstream bodies, headers,
 // exceptions, prompts, document contents or credentials into CI output.
 const provider={attempts:0,httpStatus:null,outcome:"not_called"};
 const originalFetch=globalThis.fetch;
 const routeErrors=new Set(["staging_auth_unavailable","ai_provider_unavailable","model_unavailable",
  "document_generation_failed","draft_storage_unavailable","ai_usage_unconfirmed",
  "ai_budget_unavailable","ai_budget_denied","ai_shared_budget_unavailable","ai_shared_budget_denied",
  "rate_limit_unavailable","rate_limit_exceeded","research_sources_unavailable"]);
 function observeProviderFetch(...args){
  if(args[0]!=="https://api.openai.com/v1/chat/completions")return originalFetch(...args);
  if(provider.attempts>=2){provider.outcome="request_cap";throw Error("private_provider_request_cap")}
  provider.attempts++;provider.httpStatus=null;provider.outcome="transport_failure";
  return (async()=>{
   const response=await originalFetch(...args);
   const status=response.status;
   provider.httpStatus=status;
   provider.outcome=response.ok?"http_success":
    status===401||status===403?"credential_or_permission":
    status===429?"quota_or_rate_limit":
    status===400||status===404||status===422?"request_or_model":
    status>=500?"provider_service_error":"other_http_error";
   return response;
  })();
 }
 async function requireDocumentResponse(response,stage){
  if(response.status===200)return response.json();
  let routeError="unclassified";
  try{
   const body=await response.json();
   if(routeErrors.has(body?.error))routeError=body.error;
  }catch{}
  // Only fixed stage, allowlisted route error, status and provider metadata.
  throw Error("private_document_"+stage+"_failed "+JSON.stringify({status:response.status,routeError,provider}));
 }
 const checkedDb={prepare(sql){const p=db.prepare(sql);return {bind(...args){const b=p.bind(...args);return {
  first:()=>b.first(),
  async run(){
   const result=await b.run();
   if(result?.success===true&&sql.startsWith("INSERT INTO ai_document_drafts_staging")){
    await observeDraft({tenantId,actorId:userId,conversationId:args[2],messageId:args[3]});rowsObserved++;
   }
   if(result?.success===true&&sql.startsWith("INSERT INTO ai_document_export_jobs")){
    await observeExport({id:args[0],tenantId,actorId:userId});exportObserved=true;
   }
   return result;
  }
 }}}}};
 const checkedR2={put:async(key,bytes,opts)=>{await objects.put(key,bytes,opts);await observeObject(key);objectObserved=true},head:key=>objects.head(key),get:key=>objects.get(key),delete:key=>objects.delete(key)};
 const env={APP_ENV:"staging",PUBLIC_ORIGIN:backendOrigin,SESSION_SECRET:secret,DB:authDb,AI_EXPORT_DB:checkedDb,EXPORTS:checkedR2,
  THEBE_GENERAL_AI_ENABLED:"true",THEBE_GENERAL_AI_DOCUMENTS_ENABLED:"true",THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED:"true",THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED:"true",
  AI_EXPORT_STAGING_DATABASE_ID:database,AI_EXPORT_STAGING_BUCKET:bucket,DOCK_RESEARCH_FIXTURE_TENANT_ID:tenantId,DOCK_RESEARCH_FIXTURE_USER_ID:userId,
  THEBE_GENERAL_AI_MODEL_PROVIDER:live?"openai":"workers-ai",THEBE_AI_BUDGET_ENFORCEMENT_ENABLED:"true",THEBE_AI_BUDGET_RESERVATION_MICRO_USD:live?"100000":"100",
  GENERAL_AI_RATE_LIMITER:{limit:async()=>({success:true})},
  AI_BUDGET_DB:live?authDb:{prepare:()=>({bind:()=>({run:async()=>({success:true})})})},
  ...(live?{OPENAI_API_KEY:modelKey,THEBE_GENERAL_AI_MODEL:"gpt-4.1-mini-2025-04-14"}:{}),
  AI:{run:async(model,input)=>{modelCalls++;const context=JSON.parse(input.messages.at(-1).content);
   if(modelCalls===2)assert.deepEqual(context.previousDocument,draft);
   return {response:{answer:"Here is your draft.",document:modelCalls===1?draft:revised},usage:{prompt_tokens:20,completion_tokens:10}}
  }}
 };
 const call=(path,body,{session=token,csrfHeader=csrf,origin=workspaceOrigin}={})=>relayStagingDockResearch(new Request(workspaceOrigin+path,{method:"POST",headers:{
  origin,"content-type":"application/json",cookie:"__Host-bw_session="+session,"x-csrf-token":csrfHeader
 },body:JSON.stringify(body)}),{
  environment:"staging",enabled:true,pdfEnabled:true,workspaceOrigin,
  authorizeSyntheticSession:({token,csrf})=>verifyDockResearchFixture(new Request(workspaceOrigin,{headers:{cookie:"__Host-bw_session="+token}}),env,csrf),
  service:{fetch:request=>backend.fetch(request,env)}
 });
 const general="/api/ai/general",pdf="/api/ai/exports/staging-pdf";
 const count=async()=>db.prepare("SELECT COUNT(*) AS n FROM ai_document_drafts_staging WHERE tenant_id=? AND actor_id=?").bind(tenantId,userId).first();
 let passed=false;
 try{
  if(live)globalThis.fetch=observeProviderFetch;
  assert.equal((await count()).n,0);
  assert.equal((await call(general,{question:"Draft a delivery proposal.",documentMode:true},{session:""})).status,401);
  assert.equal((await call(general,{question:"Draft a delivery proposal.",documentMode:true},{csrfHeader:"0".repeat(64)})).status,403);
  const firstResponse=await call(general,{question:live?"Write a short English delivery service proposal, title Delivery proposal, with the exact price P4,500 and the placeholder [Company name]. Use plain Latin text, no emoji or references.":"Draft a delivery proposal for P4,500.",documentMode:true});
  const first=await requireDocumentResponse(firstResponse,"creation");
  const text=doc=>doc.blocks.map(block=>block.text).join(" ");
  if(live){
   assert.equal(first.document?.documentType,"proposal");
   assert.match(text(first.document),/4[,. ]?500/);
   assert.ok(text(first.document).includes("[Company name]"));
  }else assert.deepEqual(first.document,draft);
  assert.equal((await call(general,{question:"Revise the proposal.",documentMode:true,previousDocument:draft})).status,400);
  const next=await call(general,{question:live?"Change the price to P5,200 everywhere, replace [Company name] with Example Test Trading, preserve the title and delivery service scope. Plain Latin text, no emoji or references.":"Change the price to P5,200 and add Example Test Trading.",documentMode:true,previousDraft:first.draftRef});
  const second=await requireDocumentResponse(next,"revision");
  if(live){
   assert.equal(second.document?.documentType,"proposal");
   assert.equal(second.document.title,first.document.title);
   const body=text(second.document);
   assert.match(body,/5[,. ]?200/);assert.doesNotMatch(body,/4[,. ]?500/);
   assert.ok(body.includes("Example Test Trading"));assert.ok(!body.includes("[Company name]"));
   assert.match(body,/delivery/i);
  }else assert.deepEqual(second.document,revised);
  assert.equal(first.draftRef.conversationId,second.draftRef.conversationId);assert.notEqual(first.draftRef.messageId,second.draftRef.messageId);
  assert.equal((await count()).n,2);
  assert.equal((await call(pdf,{...second.draftRef,content:"forged"})).status,400);
  assert.equal((await call(pdf,{...second.draftRef,conversationId:"foreign"})).status,404);
  const download=await call(pdf,second.draftRef);
  assert.equal(download.status,200);assert.equal(download.headers.get("content-type"),"application/pdf");
  assert.equal(download.headers.get("cache-control"),"private, no-store");
  assert.match(download.headers.get("content-disposition"),/^attachment; filename="[A-Za-z0-9_-]{1,80}\.pdf"$/);
  const pages=(await PDFDocument.load(await download.arrayBuffer())).getPageCount();assert.ok(pages>=1&&pages<=10);
  sqlite.prepare("UPDATE memberships SET status='revoked' WHERE user_id=? AND tenant_id=?").run(userId,tenantId);
  assert.equal((await call(pdf,second.draftRef)).status,403);
  if(live){
   assert.equal(modelCalls,0,"stub must never be called in live mode");
   const receipt=sqlite.prepare("SELECT COUNT(*) AS n FROM ai_usage_journal WHERE tenant_id=? AND provider='openai' AND model='gpt-4.1-mini-2025-04-14' AND usage_known=1").get(tenantId);
   assert.equal(receipt.n,2,"two confirmed provider usage receipts required");
   assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM ai_budget_reservation WHERE tenant_id=?").get(tenantId).n,2);
   assert.equal(sqlite.prepare("SELECT reserved_micro_usd AS n FROM ai_monthly_budget WHERE tenant_id=?").get(tenantId).n,200000);
  }else assert.equal(modelCalls,2);
  assert.equal(rowsObserved,2);assert.ok(exportObserved&&objectObserved);
  passed=true;
 }finally{
  if(live)globalThis.fetch=originalFetch;
  try{
   // Exact random synthetic owner only; verify global inventory separately.
   const result=await db.prepare("DELETE FROM ai_document_drafts_staging WHERE tenant_id=? AND actor_id=?").bind(tenantId,userId).run();
   assert.equal(result?.success,true);
   assert.equal((await count()).n,0);
  }finally{sqlite.close()}
 }
 assert.ok(passed);
 return {ok:true,actualDraftsObserved:2,actualExportObserved:true,actualObjectObserved:true,authenticatedRoute:true,revision:true,pdf:true,revocation:true,draftCleanup:true,modelStubbed:!live,liveProviderVerified:live,providerUsageVerified:live,hostedBrowser:false,productionReady:false};
}
