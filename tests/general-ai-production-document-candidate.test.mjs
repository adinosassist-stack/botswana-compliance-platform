import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {createProductionDocumentSource,prepareProductionDocumentAuthoring,productionDocumentProfileReady,PRODUCTION_PDF_PATH,PRODUCTION_PDF_ORIGIN,PRODUCTION_EXPORT_BUCKET} from "../cloudflare/src/ai-export-production-draft-source.js";
import {handleProductionDraftPdf} from "../server/ai-export-production-draft-download.js";
const at=Date.parse("2026-12-19T13:43:00Z");
const owner={tenant_id:"mock-production-tenant",user_id:"mock-production-owner",role:"owner",csrf_token:"test-csrf"};
const model={documentType:"letter",title:"Synthetic test letter",recipient:"Fictional recipient",date:"10 January 2027",subject:"Sample delivery",language:"en",blocks:[{type:"paragraph",text:"Deliver three items."}],references:[]};
const fixturePdf=Buffer.from("%PDF-1.7\n% transport fixture, not a real rendered document\n%%EOF\n");
function fixture({failDelete=false,failRead=false,onGet}={}){
 const sql=new DatabaseSync(":memory:");
 sql.exec(readFileSync(new URL("../docs/ai-export-production-schema-candidate.sql",import.meta.url),"utf8"));
 const db={prepare(query){
  const stmt=sql.prepare(query);return {bind(...args){return {
   async first(){return stmt.get(...args)??null},async all(){return {success:true,results:stmt.all(...args)}},async run(){return {success:true,meta:{changes:stmt.run(...args).changes}}}
  }}};
 }};
 const blobs=new Map();
 let now=at,current={...owner},writes=0,reads=0,renders=0,authReads=0,quotaCalls=0;
 const env={APP_ENV:"production",PUBLIC_ORIGIN:PRODUCTION_PDF_ORIGIN,THEBE_AI_EXPORTS_ENABLED:"true",
  THEBE_GENERAL_AI_ENABLED:"true",THEBE_GENERAL_AI_DOCUMENTS_ENABLED:"true",THEBE_AI_PRODUCTION_PDF_ENABLED:"true",THEBE_AI_PRODUCTION_RETENTION_ENABLED:"true",
  AI_EXPORT_PRODUCTION_DATABASE_ID:"d0d6f2b3-6aec-4b72-8a56-dff8de90b9b5",AI_EXPORT_PRODUCTION_BUCKET:PRODUCTION_EXPORT_BUCKET,
  THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:"true",THEBE_GENERAL_AI_MODEL:"gpt-4.1-mini-2025-04-14",
  THEBE_GENERAL_AI_RESEARCH_PROVIDER:"openai",THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD:"10000000",
  OPENAI_API_KEY:"fake-do-not-invoke",DB:{prepare(){throw Error("No production core DB query permitted")}},AI_EXPORT_DB:db,EVIDENCE:{},
  GENERAL_AI_RATE_LIMITER:{async limit(){quotaCalls++;return {success:true}}},
  EXPORTS:{
   async put(key,bytes,options){writes++;blobs.set(key,{bytes:Buffer.from(bytes),customMetadata:options.customMetadata})},
   async head(key){return blobs.get(key)??null},
   async list({prefix,limit}){const keys=[...blobs.keys()].filter(key=>key.startsWith(prefix));return {objects:keys.slice(0,limit).map(key=>({key})),truncated:keys.length>limit}},
   async get(key){reads++;if(onGet)onGet(()=>{current=null});const row=blobs.get(key);return row?{size:row.bytes.length,customMetadata:row.customMetadata,arrayBuffer:async()=>failRead?Buffer.from("corrupted"):row.bytes}:null},
   async delete(key){if(failDelete)throw Error("cleanup failure");blobs.delete(key)}
  }};
 const clock=()=>now;
 const readCurrentAuth=async()=>{authReads++;return current};
 const source=(auth=owner,read=readCurrentAuth)=>createProductionDocumentSource({env,auth,readCurrentAuth:read,clock});
 const count=table=>Number(sql.prepare("SELECT COUNT(*) AS n FROM "+table).get().n);
 const call=(ref,{settings=env,headers={},url=PRODUCTION_PDF_ORIGIN+PRODUCTION_PDF_PATH,method="POST",authenticate=readCurrentAuth,renderPdf=async()=>{renders++;return fixturePdf}}={})=>
   handleProductionDraftPdf({request:new Request(url,{method,headers:{origin:PRODUCTION_PDF_ORIGIN,"x-csrf-token":owner.csrf_token,"content-type":"application/json",...headers},...(method==="POST"?{body:JSON.stringify(ref)}:{})}),env:settings,authenticate,clock,renderPdf});
 return {sql,env,blobs,clock,source,call,count,readCurrentAuth,allowDelete:()=>{failDelete=false},setAuth:v=>{current=v},advance:ms=>{now+=ms},calls:()=>({writes,reads,renders,authReads,quotaCalls})};
}
test("default-off profile refuses stage, core/evidence aliases, misspelled flags and stale budget",async()=>{
 const f=fixture();try{
  assert.equal(productionDocumentProfileReady(f.env,at),true);
  for(const settings of [
   {...f.env,THEBE_AI_EXPORTS_ENABLED:"false"},{...f.env,THEBE_AI_PRODUCTION_RETENTION_ENABLED:"false"},{...f.env,THEBE_AI_PRODUCTION_PDF_ENABLED:true},
   {...f.env,APP_ENV:"staging"},{...f.env,PUBLIC_ORIGIN:"https://dock-staging.thebedesk.com"},
   {...f.env,AI_EXPORT_PRODUCTION_DATABASE_ID:"ee6ddc6b-9de7-43f5-97e8-39442f1d1135"},
   {...f.env,AI_EXPORT_PRODUCTION_DATABASE_ID:"11111111-2222-4333-8444-555555555555"},
   {...f.env,AI_EXPORT_PRODUCTION_DATABASE_ID:"8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce"},
   {...f.env,AI_EXPORT_DB:f.env.DB},{...f.env,EXPORTS:{...f.env.EXPORTS,list:undefined}},{...f.env,EXPORTS:f.env.EVIDENCE},{...f.env,AI_EXPORT_PRODUCTION_BUCKET:"bw-ai-exports-staging"},
   {...f.env,THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:"false"},{...f.env,GENERAL_AI_RATE_LIMITER:null},
   {...f.env,THEBE_GENERAL_AI_DOCUMENTS_ENABLED:"false"},{...f.env,THEBE_GENERAL_AI_ENABLED:"false"}
  ]){
   assert.equal(productionDocumentProfileReady(settings,at),false);
   assert.equal((await f.call({}, {settings})).status,404);
  }
  assert.equal(productionDocumentProfileReady(f.env,Date.parse("2027-01-01T00:00:00Z")),true);
  assert.equal(productionDocumentProfileReady(f.env,Date.parse("2027-01-12T23:59:59.999Z")),true);
  assert.equal(productionDocumentProfileReady(f.env,Date.parse("2027-01-13T00:00:00Z")),false);
  assert.deepEqual(f.calls(),{writes:0,reads:0,renders:0,authReads:0,quotaCalls:0});
 }finally{f.sql.close()}
});
test("authoring uses server-owned draft references, live owner session and same conversation revision",async()=>{
 const f=fixture();try{
  const prepare=body=>prepareProductionDocumentAuthoring({env:f.env,auth:owner,readCurrentAuth:f.readCurrentAuth,clock:f.clock,body});
  assert.equal((await prepare({documentMode:true,previousDocument:model})).status,400);
  const first=await prepare({documentMode:true});assert.equal(first.ok,true);assert.equal(first.previousDocument,null);
  const ref=await first.source.save(model);
  const next=await prepare({documentMode:true,previousDraft:ref});assert.equal(next.ok,true);
  assert.deepEqual(next.previousDocument,model);
  const updated={...model,date:"15 January 2027",blocks:[{type:"paragraph",text:"Deliver five items."}]};
  const revision=await next.source.save(updated,next.previous);
  assert.equal(revision.conversationId,ref.conversationId);assert.notEqual(revision.messageId,ref.messageId);
  assert.equal(f.sql.prepare("SELECT previous_message_id FROM ai_document_drafts WHERE message_id=?").get(revision.messageId).previous_message_id,ref.messageId);
  assert.deepEqual(await first.source.read(revision.conversationId,revision.messageId),updated);
  assert.equal(f.count("ai_document_drafts"),2);
  await assert.rejects(first.source.save({...model,documentType:"presentation"}),/invalid_pdf_document/);
  f.setAuth({...owner,role:"manager"});assert.equal(await first.source.read(ref.conversationId,ref.messageId),null);
  assert.equal((await prepare({documentMode:true})).status,403);
  await assert.rejects(first.source.save(model),/document_access_revoked/);
 }finally{f.sql.close()}
});
test("foreign tenant and actor references, expired and deleted parent, and revoked session cannot be reused",async()=>{
 const f=fixture();try{
  const first=f.source(),ref=await first.save(model);
  for(const other of [{...owner,tenant_id:"other-tenant"},{...owner,user_id:"different-owner"}]){
   f.setAuth(other);const source=f.source(other);
   assert.equal(await source.read(ref.conversationId,ref.messageId),null);
   await assert.rejects(source.save(model,ref),/draft_not_found/);
  }
  f.setAuth(owner);
  f.advance(3600001);assert.equal(await first.read(ref.conversationId,ref.messageId),null);
  await assert.rejects(first.save(model,ref),/draft_not_found/);
  const next=await first.save(model);f.sql.prepare("DELETE FROM ai_document_drafts WHERE message_id=?").run(next.messageId);
  await assert.rejects(first.save(model,next),/draft_not_found/);
  f.setAuth(null);assert.equal(await first.read(ref.conversationId,ref.messageId),null);
 }finally{f.sql.close()}
});
test("authenticated PDF adapter gives only exact private bytes, routes and scoped cleanup",async()=>{
 const f=fixture();try{
  const ref=await f.source().save(model);
  f.blobs.set("unrelated-object",{customMetadata:{}});
  for(const url of [PRODUCTION_PDF_ORIGIN+PRODUCTION_PDF_PATH,PRODUCTION_PDF_ORIGIN+"/?__thebe_api_path="+encodeURIComponent(PRODUCTION_PDF_PATH),PRODUCTION_PDF_ORIGIN+"/__thebe_api/ai/exports/pdf"]){
   const response=await f.call(ref,{url});
   assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),fixturePdf);
   assert.equal(response.headers.get("content-type"),"application/pdf");
   assert.equal(response.headers.get("cache-control"),"private, no-store");
   assert.match(response.headers.get("content-disposition"),/^attachment;/);
   assert.equal(f.count("ai_document_export_jobs"),0);assert.deepEqual([...f.blobs.keys()],["unrelated-object"]);
  }
  assert.equal(f.calls().writes,3);assert.equal(f.calls().reads,3);assert.equal(f.calls().renders,3);
  assert.equal(f.count("ai_document_drafts"),1);assert.equal(f.count("ai_document_export_quota"),1);
 }finally{f.sql.close()}
});
test("malformed request, origin, role, missing CSRF, forged reference and limiter deny before rendering",async()=>{
 const f=fixture();try{
  const ref=await f.source().save(model);
  const other={...owner,user_id:"other-owner"};
  for(const [request,opts,status] of [
   [ref,{url:PRODUCTION_PDF_ORIGIN+"/api/ai/exports/staging-pdf"},404],
   [ref,{url:PRODUCTION_PDF_ORIGIN+"/?__thebe_api_path="+encodeURIComponent(PRODUCTION_PDF_PATH)+"&extra=x"},404],
   [ref,{url:"https://dock-staging.thebedesk.com"+PRODUCTION_PDF_PATH},404],
   [ref,{method:"GET"},405],
   [ref,{headers:{origin:"https://evil.example"}},403],
   [ref,{headers:{"x-csrf-token":"bad"}},403],
   [ref,{authenticate:async()=>({...owner,role:"manager"})},403],
   [ref,{authenticate:async()=>other},404],
   [{...ref,document:model},{},400],
   [ref,{settings:{...f.env,GENERAL_AI_RATE_LIMITER:{limit:async()=>({success:false})}}},429]
  ])assert.equal((await f.call(request,opts)).status,status);
  assert.equal(f.calls().renders,0);assert.equal(f.calls().writes,0);
  assert.equal(f.count("ai_document_export_quota"),0);
 }finally{f.sql.close()}
});
test("six admitted renders consume the atomic quota, including failed attempts",async()=>{
 const f=fixture();try{
  const ref=await f.source().save(model);
  let attempts=0;
  const fail=async()=>{attempts++;throw Error("renderer unavailable")};
  const results=await Promise.all(Array.from({length:7},()=>f.call(ref,{renderPdf:fail})));
  assert.deepEqual(results.map(r=>r.status).sort(),[429,503,503,503,503,503,503]);
  assert.equal(attempts,6);assert.equal(f.count("ai_document_export_jobs"),0);assert.equal(f.blobs.size,0);
  assert.equal(f.sql.prepare("SELECT used FROM ai_document_export_quota").get().used,6);
 }finally{f.sql.close()}
});
test("revocation during private read and corrupted read deny bytes and remove only scoped export artifacts",async()=>{
 for(const controls of [{onGet:revoke=>revoke()},{failRead:true}]){
  const f=fixture(controls);try{
   const ref=await f.source().save(model);
   f.blobs.set("unrelated",{customMetadata:{}});
   const response=await f.call(ref);
   assert.notEqual(response.status,200);assert.match(response.headers.get("content-type"),/application\/json/);
   assert.equal(f.count("ai_document_export_jobs"),0);assert.deepEqual([...f.blobs.keys()],["unrelated"]);
  }finally{f.sql.close()}
 }
});
test("cleanup failure fails closed and preserves metadata for reviewed recovery",async()=>{
 const f=fixture({failDelete:true});try{
  const ref=await f.source().save(model);
  const response=await f.call(ref);
  assert.equal(response.status,503);assert.equal((await response.json()).error,"export_cleanup_not_verified");
  assert.equal(f.count("ai_document_export_jobs"),1);assert.equal(f.blobs.size,1);
 }finally{f.sql.close()}
});
test("production candidate real PDF renderer integration",async()=>{
 const {PDFDocument}=await import("pdf-lib");
 const {renderProductionAiPdf}=await import("../server/ai-export-production-pdf-renderer.js");
 const f=fixture();try{
  const ref=await f.source().save(model);
  const response=await f.call(ref,{renderPdf:renderProductionAiPdf});
  assert.equal(response.status,200);
  assert.equal((await PDFDocument.load(await response.arrayBuffer())).getPageCount(),1);
  assert.equal(f.count("ai_document_export_jobs"),0);assert.equal(f.blobs.size,0);
 }finally{f.sql.close()}
});
test("production candidate remains default-off and core release freeze remains explicit",()=>{
 const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");
 const profile=read("../cloudflare/wrangler.toml");
 assert.match(profile,/^THEBE_AI_EXPORTS_ENABLED = "false"$/m);
 assert.doesNotMatch(profile,/^THEBE_GENERAL_AI_DOCUMENTS_ENABLED\s*=\s*"true"/m);
 assert.doesNotMatch(profile,/AI_EXPORT_PRODUCTION_DATABASE_ID|AI_EXPORT_PRODUCTION_BUCKET|THEBE_AI_PRODUCTION_PDF_ENABLED\s*=\s*"true"/);
 assert.match(read("../cloudflare/src/agentic-core.js"),/handleProductionDraftPdf\(\{request,env,authenticate\}\)/);
 assert.match(read("../cloudflare/src/general-ai-route.js"),/prepareProductionDocumentAuthoring\(\{env,auth,readCurrentAuth,body\}\)/);
 // Browser composer/capability integration is explicitly deferred. Backend must
 // remain inaccessible under the existing feature-off deployment profile.
 assert.match(read("../cloudflare/src/production-entry.js"),/thebe-ai-production-pdf-download-enabled/);
});
test("production renderer preserves supported accented text and fails closed on unsupported glyphs or excessive layout",async()=>{
 const {PDFDocument}=await import("pdf-lib");
 const {renderProductionAiPdf}=await import("../server/ai-export-production-pdf-renderer.js");
 const bytes=await renderProductionAiPdf({...model,title:"Cafe\u0301",blocks:[{type:"bullet",text:"Š and café"}]});
 assert.equal((await PDFDocument.load(bytes)).getPageCount(),1);
 await assert.rejects(renderProductionAiPdf({...model,title:"Unsupported 😀"}),/pdf_unicode_font_required/);
 await assert.rejects(renderProductionAiPdf({...model,blocks:[{type:"paragraph",text:"x\n".repeat(2000)}]}),/pdf_page_limit/);
});
test("bounded retention cleans only expired production data even when customer activation is off",async()=>{
 const {sweepProductionDocumentRetention}=await import("../cloudflare/src/ai-export-production-retention.js");
 const f=fixture({failDelete:true});try{
  const first=await f.source().save(model);
  assert.equal((await f.call(first)).status,503);
  const initial=[...f.blobs.keys()][0];assert.equal(f.blobs.size,1);
  f.advance(3600001);const next=await f.source().save(model);
  f.blobs.set("unrelated-object",{customMetadata:{}});
  assert.deepEqual(await sweepProductionDocumentRetention({env:{...f.env,THEBE_AI_PRODUCTION_RETENTION_ENABLED:"false"},clock:f.clock}),{enabled:false});
  assert.equal(f.count("ai_document_drafts"),2);
  await assert.rejects(sweepProductionDocumentRetention({env:f.env,clock:f.clock}),/retention_cleanup_not_verified/);
  assert.equal(f.count("ai_document_export_jobs"),1);assert.ok(f.blobs.has(initial));
  f.allowDelete();
  const result=await sweepProductionDocumentRetention({env:{...f.env,THEBE_AI_EXPORTS_ENABLED:"false"},clock:f.clock});
  assert.equal(result.jobs,1);assert.equal(f.count("ai_document_export_jobs"),0);
  assert.equal(f.count("ai_document_export_quota"),0);
  assert.deepEqual([...f.blobs.keys()],["unrelated-object"]);
  assert.deepEqual(await f.source().read(next.conversationId,next.messageId),model);
  assert.equal(f.count("ai_document_drafts"),1);
 }finally{f.sql.close()}
});
test("retention refuses wrong bound resources and mismatched artifact metadata",async()=>{
 const {sweepProductionDocumentRetention}=await import("../cloudflare/src/ai-export-production-retention.js");
 const f=fixture({failDelete:true});try{
  const ref=await f.source().save(model);await f.call(ref);
  const [key,row]=[...f.blobs.entries()][0];row.customMetadata.expiresAt="123";
  f.advance(3600001);f.allowDelete();
  assert.deepEqual(await sweepProductionDocumentRetention({env:{...f.env,AI_EXPORT_DB:f.env.DB},clock:f.clock}),{enabled:false});
  await assert.rejects(sweepProductionDocumentRetention({env:f.env,clock:f.clock}),/retention_cleanup_not_verified/);
  assert.ok(f.blobs.has(key));assert.equal(f.count("ai_document_export_jobs"),1);
 }finally{f.sql.close()}
});
test("mounted production authoring preserves shared admission, persisted revision, and no paid call on rejection",async t=>{
 const {handleGeneralAiRoute}=await import("../cloudflare/src/general-ai-route.js");
 const f=fixture();
 const calls=[];let unsupported=false;
 f.env.DB={prepare(sql){return {bind(...args){return {run:async()=>{calls.push(sql.includes("global_reservation")?"reserve":"settle");return {success:true}}}}}}};
 t.mock.method(Date,"now",()=>f.clock());
 t.mock.method(globalThis,"fetch",async(url,opts)=>{
  assert.equal(url,"https://api.openai.com/v1/chat/completions");
  const body=JSON.parse(opts.body);calls.push("model");
  const context=JSON.parse(body.messages.at(-1).content);
  const next=unsupported?{...model,title:"Unsupported 😀"}:context.previousDocument?{...model,title:"Revised letter"}:model;
  return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({answer:"Here is your draft.",document:next})}}],usage:{prompt_tokens:20,completion_tokens:10}}),{headers:{"content-type":"application/json"}});
 });
 const call=(body,settings=f.env)=>handleGeneralAiRoute({request:new Request(PRODUCTION_PDF_ORIGIN+"/api/ai/general",{method:"POST",headers:{origin:PRODUCTION_PDF_ORIGIN,"x-csrf-token":owner.csrf_token,"content-type":"application/json"},body:JSON.stringify({documentMode:true,...body})}),path:"/api/ai/general",env:settings,auth:owner,readCurrentAuth:f.readCurrentAuth});
 try{
  const disabled=await call({question:"Draft a letter to a supplier."},{...f.env,THEBE_AI_PRODUCTION_PDF_ENABLED:"false"});
  assert.equal(disabled.status,404);
  const forged=await call({question:"Revise this letter.",previousDocument:model});
  assert.equal(forged.status,400);
  const liveResearch=await call({question:"Search the live web for current industry prices and draft a report."},{...f.env,THEBE_GENERAL_AI_RESEARCH_ENABLED:"true"});
  assert.equal(liveResearch.status,403);
  assert.deepEqual(calls,[]);
  const first=await call({question:"Draft a letter to a supplier."});
  assert.equal(first.status,200);const draft=await first.json();assert.ok(draft.draftRef);
  const second=await call({question:"Revise the letter.",previousDraft:draft.draftRef});
  assert.equal(second.status,200);const revised=await second.json();
  assert.equal(revised.document.title,"Revised letter");
  assert.equal(revised.draftRef.conversationId,draft.draftRef.conversationId);
  assert.deepEqual(calls,["reserve","model","settle","reserve","model","settle"]);
  unsupported=true;
  const denied=await call({question:"Revise the letter.",previousDraft:revised.draftRef});
  assert.equal(denied.status,422);
  assert.equal((await denied.json()).error,"pdf_unicode_font_required");
  assert.equal(f.count("ai_document_drafts"),2);
  assert.deepEqual(calls,["reserve","model","settle","reserve","model","settle","reserve","model","settle"]);
  f.setAuth(null);assert.equal((await call({question:"Draft a letter."})).status,403);
  assert.equal(calls.length,9);
 }finally{f.sql.close()}
});

test("unsupported glyph or excessive layout cannot persist a new draft or overwrite its valid parent",async()=>{
 const f=fixture();try{
  const source=f.source(),ref=await source.save(model);
  await assert.rejects(source.save({...model,title:"Unsupported 😀"}),/pdf_unicode_font_required/);
  await assert.rejects(source.save({...model,blocks:[{type:"paragraph",text:"x\n".repeat(2000)}]},ref),/pdf_page_limit/);
  assert.equal(f.count("ai_document_drafts"),1);
  assert.deepEqual(await source.read(ref.conversationId,ref.messageId),model);
  assert.equal(f.calls().writes,0);
 }finally{f.sql.close()}
});
test("approved erasure checkpoints fence only the affected tenant and wait for row and orphan cleanup",async()=>{
 const {checkpointProductionDocumentErasure:checkpoint}=await import("../cloudflare/src/ai-export-production-erasure.js");
 const {sweepProductionDocumentRetention:sweep}=await import("../cloudflare/src/ai-export-production-retention.js");
 const {createAiExportD1Quota}=await import("../server/ai-export-atomic-quota.js");
 const f=fixture({failDelete:true});try{
  const source=f.source(),ref=await source.save(model);
  assert.equal((await f.call(ref)).status,503);
  assert.equal(f.count("ai_document_export_jobs"),1);
  const other={...owner,tenant_id:"mock-production-tenant-other"};
  f.setAuth(other);const otherRef=await f.source(other).save(model);f.setAuth(owner);
  const context={authenticated:true,workspaceMember:true,tenantId:owner.tenant_id,actorId:owner.user_id};
  const quota=createAiExportD1Quota({db:f.env.AI_EXPORT_DB,enabled:true,clock:f.clock});
  assert.equal((await quota.admit(context)).allowed,true);
  const check=()=>checkpoint({env:f.env,tenantId:owner.tenant_id,clock:f.clock});
  assert.deepEqual(await check(),{enabled:true,done:false});
  assert.equal(await source.isActive(),false);
  assert.equal(await source.read(ref.conversationId,ref.messageId),null);
  await assert.rejects(source.save(model),/document_access_revoked/);
  assert.equal((await f.call(ref)).status,404);
  assert.equal((await quota.admit(context)).allowed,false);
  assert.throws(()=>f.sql.prepare("UPDATE ai_document_drafts SET expires_at=expires_at+1000 WHERE tenant_id=?").run(owner.tenant_id),/document_tenant_erasure_fenced/);
  assert.throws(()=>f.sql.prepare("INSERT INTO ai_document_export_jobs SELECT ?,tenant_id,actor_id,conversation_id,message_id,content_hash,format,document_type,status,object_key,created_at,expires_at FROM ai_document_export_jobs WHERE tenant_id=?").run(crypto.randomUUID(),owner.tenant_id),/document_tenant_erasure_fenced/);
  f.setAuth(other);assert.deepEqual(await f.source(other).read(otherRef.conversationId,otherRef.messageId),model);f.setAuth(owner);
  f.advance(11*60*1000);
  assert.deepEqual(await check(),{enabled:true,done:false});
  const key="ai-exports/"+owner.tenant_id+"/interrupted-object";
  const otherKey="ai-exports/"+other.tenant_id+"/untouched-object";
  f.blobs.set(key,{customMetadata:{}});f.blobs.set(otherKey,{customMetadata:{}});
  f.advance(2*3600000);
  f.allowDelete();
  await sweep({env:f.env,clock:f.clock});
  assert.equal(f.count("ai_document_drafts"),0);
  assert.equal(f.count("ai_document_export_quota"),0);
  assert.equal(f.count("ai_document_export_jobs"),0);
  assert.deepEqual(await check(),{enabled:true,done:false});
  f.blobs.delete(key); // synthetic lifecycle backstop, not a prefix deletion
  assert.deepEqual(await check(),{enabled:true,done:true});
  assert.ok(f.blobs.has(otherKey));
  f.setAuth(other);assert.ok(await f.source(other).save(model));
  assert.equal(f.count("ai_document_erasure_fences"),1);
  assert.equal(otherRef.conversationId.length,36);
 }finally{f.sql.close()}
});
test("erasure fails closed on partial storage and malformed listing; core-only mode is untouched",async()=>{
 const {checkpointProductionDocumentErasure:checkpoint}=await import("../cloudflare/src/ai-export-production-erasure.js");
 const f=fixture();try{
  const check=env=>checkpoint({env,tenantId:owner.tenant_id,clock:f.clock});
  assert.deepEqual(await check({APP_ENV:"production",PUBLIC_ORIGIN:PRODUCTION_PDF_ORIGIN,THEBE_AI_EXPORTS_ENABLED:"false"}),{enabled:false,done:true});
  await assert.rejects(check({...f.env,AI_EXPORT_DB:f.env.DB}),/ai_document_erasure_unverified/);
  await assert.rejects(check({...f.env,THEBE_AI_PRODUCTION_RETENTION_ENABLED:"false"}),/ai_document_erasure_unverified/);
  await check(f.env);f.advance(11*60*1000);
  await assert.rejects(check({...f.env,EXPORTS:{...f.env.EXPORTS,list:async()=>({objects:[{key:"unrelated-object"}],truncated:false})}}),/ai_document_erasure_unverified/);
  await assert.rejects(check({...f.env,EXPORTS:{...f.env.EXPORTS,list:async()=>({objects:[],truncated:true})}}),/ai_document_erasure_unverified/);
  assert.deepEqual(await check(f.env),{enabled:true,done:true});
 }finally{f.sql.close()}
});
test("existing approved tenant deletion gates both entry and finalization on private erasure",()=>{
 const source=readFileSync(new URL("../cloudflare/src/worker.js",import.meta.url),"utf8");
 const process=source.slice(source.indexOf("async function processDeletionRequest("),source.indexOf("async function sha256ArrayBuffer"));
 const finalize=source.slice(source.indexOf("async function finalizeTenantDeletion("),source.indexOf("async function processDeletionRequest("));
 assert.ok(process.includes("guardTenantDocumentErasure(env,dr,token)"));
 assert.ok(process.indexOf("activeLegalHold")<process.indexOf("guardTenantDocumentErasure"));
 assert.ok(process.indexOf("guardTenantDocumentErasure")<process.indexOf("purgeDailyReportAttachments"));
 assert.ok(finalize.indexOf("activeLegalHold")<finalize.indexOf("guardTenantDocumentErasure"));
 assert.ok(finalize.indexOf("guardTenantDocumentErasure")<finalize.indexOf("env.DB.batch"));
});
test("actual worker erasure guard preserves claim state, retry budget, legal hold and fail-closed core deletion",async()=>{
 const {checkpointProductionDocumentErasure}=await import("../cloudflare/src/ai-export-production-erasure.js");
 const f=fixture(),core=new DatabaseSync(":memory:");
 try{
  core.exec("CREATE TABLE deletion_requests(id TEXT PRIMARY KEY,tenant_id TEXT,status TEXT,attempts INTEGER,processing_token TEXT,processing_started_at TEXT,last_error TEXT); CREATE TABLE legal_holds(id TEXT PRIMARY KEY,tenant_id TEXT,status TEXT,active INTEGER,reason TEXT)");
  const tenant=owner.tenant_id,dr={id:"synthetic-erasure",tenant_id:tenant},token="synthetic-claim";
  core.prepare("INSERT INTO deletion_requests VALUES(?,?,'processing',3,?,NULL,NULL)").run(dr.id,tenant,token);
  core.prepare("INSERT INTO deletion_requests VALUES('foreign','foreign-tenant','processing',4,'foreign-claim',NULL,NULL)").run();
  const DB={prepare(query){const stmt=core.prepare(query);return {bind(...args){return {async first(){return stmt.get(...args)??null},async run(){return {success:true,meta:{changes:stmt.run(...args).changes}}}}}}}};
  const source=readFileSync(new URL("../cloudflare/src/worker.js",import.meta.url),"utf8");
  const hold=source.slice(source.indexOf("async function activeLegalHold("),source.indexOf("const TENANT_NON_CASCADE_PURGE_SQL="));
  const helpers=source.slice(source.indexOf("async function releaseTenantDeletionClaim("),source.indexOf("async function finalizeTenantDeletion("));
  const guard=new Function("checkpointProductionDocumentErasure",hold+helpers+"return guardTenantDocumentErasure;")(args=>checkpointProductionDocumentErasure({...args,clock:f.clock}));
  const row=()=>core.prepare("SELECT status,attempts,processing_token,last_error FROM deletion_requests WHERE id=?").get(dr.id);
  const claim=()=>core.prepare("UPDATE deletion_requests SET status='processing',attempts=3,processing_token=? WHERE id=?").run(token,dr.id);
  assert.equal(await guard({DB},dr,token),null);
  assert.equal(row().attempts,3);
  const incomplete={DB,APP_ENV:"production",THEBE_AI_PRODUCTION_RETENTION_ENABLED:"true"};
  assert.equal((await guard(incomplete,dr,token)).error,"ai_document_erasure_unverified");
  assert.equal(row().status,"failed");
  assert.equal(row().processing_token,null);
  assert.equal(f.count("ai_document_erasure_fences"),0);
  claim();
  const env={...f.env,DB};
  assert.deepEqual(await guard(env,dr,token),{ok:false,inProgress:true,error:"ai_document_cleanup_in_progress"});
  assert.equal(row().status,"approved");
  assert.equal(row().attempts,2,"successful drain continuation must not consume a failed attempt");
  assert.equal(row().processing_token,null);
  assert.equal(f.count("ai_document_erasure_fences"),1);
  claim();
  core.prepare("INSERT INTO legal_holds VALUES('synthetic-hold',?,'active',1,'synthetic')").run(tenant);
  assert.equal((await guard(env,dr,token)).error,"legal_hold_active");
  assert.equal(row().status,"blocked");
  core.exec("UPDATE legal_holds SET active=0,status='released'");
  claim();
  f.advance(11*60*1000);
  assert.equal(await guard(env,dr,token),null);
  assert.equal(row().status,"processing");
  assert.equal(core.prepare("SELECT attempts FROM deletion_requests WHERE id='foreign'").get().attempts,4);
 }finally{core.close();f.sql.close()}
});

test("Luna mounted 747 authoring keeps actual isolated shared ledger, draft linkage and fail-closed admission",async t=>{
 const {handleGeneralAiRoute}=await import("../cloudflare/src/general-ai-route.js");
 const {Miniflare,convertV4MiniflareOptions}=await import("miniflare");
 const {splitSqliteMigrationStatements}=await import("../scripts/sqlite-migration-statements.mjs");
 const f=fixture();const mf=new Miniflare(convertV4MiniflareOptions({modules:true,
  script:"export default {fetch(){return new Response('isolated')}}",compatibilityDate:"2026-09-03",d1Databases:{DB:"luna-offline-pdf-ledger"}}));
 t.after(()=>mf.dispose());
 const DB=await mf.getD1Database("DB");
 for(const name of ["general-ai-shared-budget.sql","general-ai-shared-budget-settlement.sql"]){
  const sql=readFileSync(new URL("../cloudflare/schema/"+name,import.meta.url),"utf8");
  await DB.batch(splitSqliteMigrationStatements(sql).map(s=>DB.prepare(s)));
 }
 f.env.DB=DB;f.env.THEBE_GENERAL_AI_MODEL="gpt-6-luna";f.env.THEBE_GENERAL_AI_LUNA_PROFILE_ENABLED="true";
 t.mock.method(Date,"now",()=>Date.parse("2027-01-01T12:00:00Z"));
 let calls=0;const count=table=>DB.prepare("SELECT count(*) AS n FROM "+table).first();
 t.mock.method(globalThis,"fetch",async(url,opts)=>{
  calls++;assert.equal(url,"https://api.openai.com/v1/chat/completions");
  const body=JSON.parse(opts.body);assert.equal(body.model,"gpt-6-luna");
  assert.equal(body.reasoning_effort,"none");assert.equal(body.response_format.json_schema.strict,true);
  const reservations=await count("general_ai_global_luna_reservation");assert.equal(reservations.n,calls);
  const context=JSON.parse(body.messages.at(-1).content);
  const document=context.previousDocument?{...model,title:"Revised Luna letter"}:model;
  return Response.json({model:"gpt-6-luna",service_tier:"default",choices:[{finish_reason:"stop",message:{content:JSON.stringify({answer:"Synthetic draft",document})}}],usage:{prompt_tokens:2000,completion_tokens:500}});
 });
 const call=body=>handleGeneralAiRoute({request:new Request(PRODUCTION_PDF_ORIGIN+"/api/ai/general",{method:"POST",headers:{origin:PRODUCTION_PDF_ORIGIN,"x-csrf-token":owner.csrf_token,"content-type":"application/json"},body:JSON.stringify({documentMode:true,...body})}),path:"/api/ai/general",env:f.env,auth:owner,readCurrentAuth:f.readCurrentAuth});
 try{
  const denied=await call({question:"Draft a letter to a supplier."});
  assert.equal(denied.status,503);assert.equal((await denied.json()).error,"ai_shared_budget_unavailable");
  assert.equal(calls,0);assert.equal((await count("general_ai_global_reservation")).n,0);
  const luna=readFileSync(new URL("../cloudflare/schema/general-ai-luna-settlement.sql",import.meta.url),"utf8");
  await DB.batch(splitSqliteMigrationStatements(luna).map(s=>DB.prepare(s)));
  const first=await call({question:"Draft a letter to a supplier."});assert.equal(first.status,200);const draft=await first.json();
  const second=await call({question:"Revise the letter.",previousDraft:draft.draftRef});assert.equal(second.status,200);const revised=await second.json();
  assert.equal(revised.document.title,"Revised Luna letter");
  assert.equal(revised.draftRef.conversationId,draft.draftRef.conversationId);
  assert.equal(f.count("ai_document_drafts"),2);
  assert.equal(calls,2);assert.equal((await count("general_ai_global_luna_reservation")).n,2);
  assert.equal((await count("general_ai_global_luna_settlement")).n,2);
  assert.equal((await DB.prepare("SELECT sum(charged_micro_usd) AS n FROM general_ai_global_luna_settlement").first()).n,900);
  f.setAuth(null);assert.equal((await call({question:"Draft a letter."})).status,403);assert.equal(calls,2);
 }finally{f.sql.close()}
});
