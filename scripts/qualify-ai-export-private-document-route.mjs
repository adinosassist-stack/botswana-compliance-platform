/** Protected remote-binding route integration. No deployed Worker, external ingress,
 * paid model call, production credential or customer data. The actual staging
 * backend and relay execute with local synthetic authentication and real D1/R2.
 */
import assert from "node:assert/strict";
import {createHmac,randomBytes} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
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
export async function qualifyPrivateDocumentRoute({db,objects,observeDraft,observeExport,observeObject}={}){
 for(const callback of [observeDraft,observeExport,observeObject])assert.equal(typeof callback,"function");
 const suffix=randomBytes(16).toString("hex"),tenantId="dock-fixture-"+suffix+"-tenant",userId="dock-fixture-"+suffix+"-user";
 const token=randomBytes(32).toString("hex"),csrf=randomBytes(32).toString("hex"),secret=randomBytes(32).toString("hex");
 const sqlite=new DatabaseSync(":memory:");
 sqlite.exec("CREATE TABLE users(id TEXT,email TEXT,session_generation INTEGER);CREATE TABLE memberships(user_id TEXT,tenant_id TEXT,role TEXT,status TEXT);CREATE TABLE sessions(token_hash TEXT,user_id TEXT,tenant_id TEXT,csrf_token TEXT,session_generation INTEGER,expires_at TEXT)");
 sqlite.prepare("INSERT INTO users VALUES(?,?,1)").run(userId,"dock-fixture-"+suffix+"@dock.invalid");
 sqlite.prepare("INSERT INTO memberships VALUES(?,?,'owner','active')").run(userId,tenantId);
 sqlite.prepare("INSERT INTO sessions VALUES(?,?,?,?,1,datetime('now','+10 minutes'))").run(createHmac("sha256",secret).update(token).digest("hex"),userId,tenantId,csrf);
 const authDb={prepare(sql){const stmt=sqlite.prepare(sql);return {bind(...params){return {async first(){return stmt.get(...params)??null}}}}}};
 let modelCalls=0,rowsObserved=0,exportObserved=false,objectObserved=false;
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
  THEBE_GENERAL_AI_MODEL_PROVIDER:"workers-ai",THEBE_AI_BUDGET_ENFORCEMENT_ENABLED:"true",THEBE_AI_BUDGET_RESERVATION_MICRO_USD:"100",
  GENERAL_AI_RATE_LIMITER:{limit:async()=>({success:true})},
  AI_BUDGET_DB:{prepare:()=>({bind:()=>({run:async()=>({success:true})})})},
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
  assert.equal((await count()).n,0);
  assert.equal((await call(general,{question:"Draft a delivery proposal.",documentMode:true},{session:""})).status,401);
  assert.equal((await call(general,{question:"Draft a delivery proposal.",documentMode:true},{csrfHeader:"0".repeat(64)})).status,403);
  const firstResponse=await call(general,{question:"Draft a delivery proposal for P4,500.",documentMode:true});
  assert.equal(firstResponse.status,200);const first=await firstResponse.json();assert.deepEqual(first.document,draft);
  assert.equal((await call(general,{question:"Revise the proposal.",documentMode:true,previousDocument:draft})).status,400);
  const next=await call(general,{question:"Change the price to P5,200 and add Example Test Trading.",documentMode:true,previousDraft:first.draftRef});
  assert.equal(next.status,200);const second=await next.json();assert.deepEqual(second.document,revised);
  assert.equal(first.draftRef.conversationId,second.draftRef.conversationId);assert.notEqual(first.draftRef.messageId,second.draftRef.messageId);
  assert.equal((await count()).n,2);
  assert.equal((await call(pdf,{...second.draftRef,content:"forged"})).status,400);
  assert.equal((await call(pdf,{...second.draftRef,conversationId:"foreign"})).status,404);
  const download=await call(pdf,second.draftRef);
  assert.equal(download.status,200);assert.equal(download.headers.get("content-type"),"application/pdf");
  assert.equal(download.headers.get("cache-control"),"private, no-store");
  assert.match(download.headers.get("content-disposition"),/^attachment; filename="Delivery-proposal.pdf"$/);
  assert.equal((await PDFDocument.load(await download.arrayBuffer())).getPageCount(),1);
  sqlite.prepare("UPDATE memberships SET status='revoked' WHERE user_id=? AND tenant_id=?").run(userId,tenantId);
  assert.equal((await call(pdf,second.draftRef)).status,403);
  assert.equal(modelCalls,2);assert.equal(rowsObserved,2);assert.ok(exportObserved&&objectObserved);
  passed=true;
 }finally{
  try{
   // Exact random synthetic owner only; verify global inventory separately.
   const result=await db.prepare("DELETE FROM ai_document_drafts_staging WHERE tenant_id=? AND actor_id=?").bind(tenantId,userId).run();
   assert.equal(result?.success,true);
   assert.equal((await count()).n,0);
  }finally{sqlite.close()}
 }
 assert.ok(passed);
 return {ok:true,actualDraftsObserved:2,actualExportObserved:true,actualObjectObserved:true,authenticatedRoute:true,revision:true,pdf:true,revocation:true,draftCleanup:true,modelStubbed:true,hostedBrowser:false,productionReady:false};
}
