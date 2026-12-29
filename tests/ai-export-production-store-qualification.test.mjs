/** Offline only. No remote Cloudflare identifiers, tokens, provider calls,
 * migrations or deployment. The optional workerd test uses disposable local
 * D1/R2 bindings, not the existing live staging schema. */
import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {unstable_splitSqlQuery} from "wrangler";
import {createProductionDocumentSource,prepareCompatibleStagingDocumentAuthoring,PRODUCTION_PDF_ORIGIN,PRODUCTION_PDF_PATH,PRODUCTION_EXPORT_BUCKET} from "../cloudflare/src/ai-export-production-draft-source.js";
import {handleCompatibleStagingDraftPdf,handleProductionDraftPdf} from "../server/ai-export-production-draft-download.js";
import {COMPATIBLE_STAGING_ORIGIN,COMPATIBLE_STAGING_PDF_PATH,COMPATIBLE_STAGING_DATABASE,COMPATIBLE_STAGING_BUCKET} from "../cloudflare/src/ai-export-compatible-staging-context.js";
import {checkpointProductionDocumentErasure} from "../cloudflare/src/ai-export-production-erasure.js";
import {sweepProductionDocumentRetention} from "../cloudflare/src/ai-export-production-retention.js";
import {PDFDocument} from "pdf-lib";
import {inspectReleaseDelta} from "../scripts/check-ai-document-release-scope.mjs";
import {handleGeneralAiRoute} from "../cloudflare/src/general-ai-route.js";
const schema=readFileSync(new URL("../docs/ai-export-production-schema-candidate.sql",import.meta.url),"utf8");
const digest="b6c81a56bea6fee2d454f08d6f97418e67d14350069b91dbfab5b9e3e914d398";
const model={documentType:"letter",title:"Šoma — Āfrika",recipient:"Mma Môtshabi",date:"20 December 2026",subject:"Synthetic delivery",language:"en",blocks:[{type:"paragraph",text:"Synthetic Łódź draft."}],references:[]};
const owner={tenant_id:"synthetic-qualify-one",user_id:"synthetic-owner",role:"owner",csrf_token:"synthetic-csrf"};
const foreign={...owner,tenant_id:"synthetic-qualify-two"};
const id="11111111-2222-4333-8444-555555555555";
const schemaQuery="SELECT type,name,tbl_name,sql FROM sqlite_master WHERE substr(name,1,7)<>'sqlite_' AND NOT (type='table' AND name='_cf_METADATA') ORDER BY type,name";
const fingerprint=rows=>createHash("sha256").update(JSON.stringify(rows.map(({type,name,tbl_name,sql})=>[type,name,tbl_name,sql]))).digest("hex");
function expectedSchema(){
 const sql=new DatabaseSync(":memory:");
 try{sql.exec(schema);return fingerprint(sql.prepare(schemaQuery).all())}finally{sql.close()}
}
test("release-scope gate refuses unrelated paths and non-regular tree entries",()=>{
 const entry=(path,mode="100644",status="M")=>":100644 "+mode+" "+"a".repeat(40)+" "+"b".repeat(40)+" "+status+"\0"+path+"\0";
 const eligible=entry("cloudflare/src/ai-export-production-draft-source.js");
 const result=inspectReleaseDelta(eligible);
 assert.deepEqual(result.changed,["cloudflare/src/ai-export-production-draft-source.js"]);
 assert.match(result.digest,/^[a-f0-9]{64}$/);
 for(const path of ["release/production.json","cloudflare/wrangler.toml","cloudflare/src/employee-self-service.js","public/js/quotation-logo-editor.mjs",".github/workflows/production.yml","cloudflare/migrations/example.sql"])
  assert.throws(()=>inspectReleaseDelta(eligible+entry(path)),/out_of_scope/);
 assert.throws(()=>inspectReleaseDelta(entry("cloudflare/src/ai-export-production-draft-source.js","120000")),/out_of_scope/);
 assert.throws(()=>inspectReleaseDelta(eligible+eligible),/out_of_scope/);
 assert.throws(()=>inspectReleaseDelta(""),/invalid_tree_delta/);
});
test("existing staging DDL is incompatible; IF NOT EXISTS is not schema migration",()=>{
 const sql=new DatabaseSync(":memory:");
 try{
  for(const path of ["ai-export-d1-schema-candidate.sql","ai-export-staging-draft-schema-candidate.sql"])
   sql.exec(readFileSync(new URL("../docs/"+path,import.meta.url),"utf8"));
  assert.notEqual(fingerprint(sql.prepare(schemaQuery).all()),expectedSchema());
  // Hypothetical application on this disposable fixture cannot be accepted.
  sql.exec(schema);
  assert.notEqual(fingerprint(sql.prepare(schemaQuery).all()),expectedSchema());
  assert.match(sql.prepare("SELECT sql FROM sqlite_master WHERE name='ai_document_export_jobs'").get().sql,/docx/);
 }finally{sql.close()}
});
async function qualify(db,bucket,t){
 assert.equal(createHash("sha256").update(schema).digest("hex"),digest);
 const statements=unstable_splitSqlQuery(schema);
 assert.equal(statements.length,14);
 // Use the pinned Wrangler parser, including complete BEGIN/END triggers.
 for(let pass=0;pass<2;pass++){
  // Prepare each statement only after its dependencies exist; the same
  // sequence is reproducible on a fresh dedicated database.
  for(const statement of statements)assert.equal((await db.prepare(statement).run()).success,true);
 }
 assert.equal(fingerprint((await db.prepare(schemaQuery).all()).results),expectedSchema(),"wrong dedicated export schema");
 const objects=await db.prepare("SELECT type,name FROM sqlite_master WHERE type IN ('table','trigger') AND name LIKE 'ai_document_%' ORDER BY name").all();
 assert.equal(objects.results.filter(x=>x.type==="table").length,4);
 assert.equal(objects.results.filter(x=>x.type==="trigger").length,6);
 let now=Date.parse("2026-12-19T13:43:00Z"),auth=owner;
 const clock=()=>now,readCurrentAuth=async()=>auth;
 const env={APP_ENV:"production",PUBLIC_ORIGIN:PRODUCTION_PDF_ORIGIN,THEBE_AI_EXPORTS_ENABLED:"true",THEBE_GENERAL_AI_ENABLED:"true",
  THEBE_GENERAL_AI_DOCUMENTS_ENABLED:"true",THEBE_AI_PRODUCTION_PDF_ENABLED:"true",THEBE_AI_PRODUCTION_RETENTION_ENABLED:"true",
  AI_EXPORT_PRODUCTION_DATABASE_ID:id,AI_EXPORT_PRODUCTION_BUCKET:PRODUCTION_EXPORT_BUCKET,THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:"true",
  THEBE_GENERAL_AI_MODEL:"gpt-4.1-mini-2025-04-14",THEBE_GENERAL_AI_RESEARCH_PROVIDER:"openai",THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD:"10000000",
  OPENAI_API_KEY:"fake-never-invoke",DB:{prepare(){throw Error("core database must not be accessed")}},AI_EXPORT_DB:db,EVIDENCE:{},EXPORTS:bucket,
  GENERAL_AI_RATE_LIMITER:{async limit(){return {success:true}}}};
 const source=who=>createProductionDocumentSource({env,auth:who,readCurrentAuth,clock});
 const count=async table=>(await db.prepare("SELECT count(*) n FROM "+table).first()).n;
 const call=ref=>handleProductionDraftPdf({request:new Request(PRODUCTION_PDF_ORIGIN+PRODUCTION_PDF_PATH,{method:"POST",headers:{origin:PRODUCTION_PDF_ORIGIN,"x-csrf-token":owner.csrf_token,"content-type":"application/json"},body:JSON.stringify(ref)}),env,authenticate:readCurrentAuth,clock});
 // Real mounted document handler and renderer; fake provider and recorded core
 // budget statements only. All other fetches fail closed except local workerd.
 const calls=[],originalFetch=globalThis.fetch;
 env.DB={prepare(sql){
  const kind=sql.includes("INSERT INTO general_ai_global_reservation")?"reserve":sql.includes("INSERT INTO general_ai_global_settlement")?"settle":null;
  assert.ok(kind,"unexpected core database query");
  return {bind(...args){return {async run(){calls.push({kind,args});return {success:true}}}}};
 }};
 const dateMock=t.mock.method(Date,"now",()=>now);
 const fetchMock=t.mock.method(globalThis,"fetch",async(url,opts)=>{
  const target=new URL(url instanceof Request?url.url:String(url));
  if(target.href!=="https://api.openai.com/v1/chat/completions"){
   assert.ok(target.protocol==="http:"&&target.hostname==="127.0.0.1","external fetch forbidden");
   return originalFetch(url,opts);
  }
  const context=JSON.parse(JSON.parse(opts.body).messages.at(-1).content);
  const isRevision=calls.filter(x=>x.kind==="model").length===1;
  assert.equal(context.previousDocument?.title??null,isRevision?model.title:null);
  assert.equal(calls.at(-1).kind,"reserve");
  assert.ok(calls.filter(x=>x.kind==="model").length<2,"unexpected third provider invocation");
  calls.push({kind:"model"});
  return Response.json({choices:[{message:{content:JSON.stringify({answer:"Synthetic fixture",document:isRevision?{...model,title:"Revised Šoma"}:model})}}],usage:{prompt_tokens:20,completion_tokens:10}});
 });
 const author=(body,settings=env)=>handleGeneralAiRoute({request:new Request(PRODUCTION_PDF_ORIGIN+"/api/ai/general",{method:"POST",headers:{origin:PRODUCTION_PDF_ORIGIN,"x-csrf-token":owner.csrf_token,"content-type":"application/json"},body:JSON.stringify({documentMode:true,...body})}),path:"/api/ai/general",env:settings,auth,readCurrentAuth});
 let initial,revision;
 try{
  assert.equal((await author({question:"Draft a supplier letter."},{...env,THEBE_AI_PRODUCTION_PDF_ENABLED:"false"})).status,404);
  assert.equal((await author({question:"Revise the letter.",previousDocument:model})).status,400);
  assert.deepEqual(calls,[]);
  const first=await author({question:"Draft a supplier letter."});assert.equal(first.status,200);
  const created=await first.json();initial=created.draftRef;
  auth=foreign;
  assert.equal((await author({question:"Revise the letter.",previousDraft:initial})).status,404);
  auth=owner;
  const second=await author({question:"Revise the letter.",previousDraft:initial});assert.equal(second.status,200);
  const revised=await second.json();revision=revised.draftRef;assert.equal(revised.document.title,"Revised Šoma");
  assert.deepEqual(calls.map(x=>x.kind),["reserve","model","settle","reserve","model","settle"]);
  for(const i of [0,3]){
   assert.deepEqual(calls[i].args.slice(1),[100000,"chat"]);
   assert.deepEqual(calls[i+2].args,[calls[i].args[0],"gpt-4.1-mini-2025-04-14",20,10,0,24]);
  }
  assert.notEqual(calls[0].args[0],calls[3].args[0]);
 }finally{fetchMock.mock.restore();dateMock.mock.restore()}
 assert.equal(await count("ai_document_drafts"),2);
 assert.equal(revision.conversationId,initial.conversationId);assert.notEqual(revision.messageId,initial.messageId);
 auth=foreign;
 const other=await source(foreign).save({...model,title:"Other tenant"});
 assert.equal(await source(foreign).read(revision.conversationId,revision.messageId),null);
 assert.equal((await call(revision)).status,404);
 auth=owner;
 const pdf=await call(revision);
 assert.equal(pdf.status,200);assert.equal((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount(),1);
 assert.equal(await count("ai_document_export_jobs"),0);
 assert.equal((await bucket.list()).objects.length,0);
 // Simulate termination after the private object is stored but before the
 // queued job is completed. Retention must reconcile that exact key.
 const job=crypto.randomUUID(),key="ai-exports/"+owner.tenant_id+"/"+job,expires=now+600000;
 const orphan="ai-exports/"+owner.tenant_id+"/synthetic-orphan",otherKey="ai-exports/"+foreign.tenant_id+"/synthetic-untouched";
 const contentHash="a".repeat(64);
 await db.prepare("INSERT INTO ai_document_export_jobs(id,tenant_id,actor_id,conversation_id,message_id,content_hash,format,document_type,status,object_key,created_at,expires_at) VALUES(?,?,?,?,?,?,'pdf','letter','queued',NULL,?,?)").bind(job,owner.tenant_id,owner.user_id,revision.conversationId,revision.messageId,contentHash,now,expires).run();
 await bucket.put(key,"synthetic-interrupted-bytes",{customMetadata:{expiresAt:String(expires),sha256:contentHash}});
 await bucket.put(orphan,"synthetic-orphan");
 await bucket.put(otherKey,"synthetic-foreign");
 const check=()=>checkpointProductionDocumentErasure({env,tenantId:owner.tenant_id,clock});
 assert.deepEqual(await check(),{enabled:true,done:false});
 await assert.rejects(source(owner).save(model),/document_access_revoked/);
 await assert.rejects(db.prepare("INSERT INTO ai_document_export_quota(tenant_id,actor_id,window_start,used) VALUES(?,?,?,1)").bind(owner.tenant_id,owner.user_id,now+999).run(),/document_tenant_erasure_fenced/);
 await assert.rejects(db.prepare("UPDATE ai_document_export_jobs SET status='completed',object_key=? WHERE id=?").bind(key,job).run(),/document_tenant_erasure_fenced/);
 assert.equal((await call(revision)).status,404);
 auth=foreign;
 assert.equal((await source(foreign).read(other.conversationId,other.messageId)).title,"Other tenant");
 // Authoring and downloads are disabled during rollback/drain, but the
 // retention/erasure gate and private bindings remain available.
 env.THEBE_AI_PRODUCTION_PDF_ENABLED="false";
 env.THEBE_AI_EXPORTS_ENABLED="false";
 assert.equal((await call(other)).status,404);
 now+=2*3600000;
 const cleanup=await sweepProductionDocumentRetention({env,clock});
 assert.equal(cleanup.jobs,1);assert.equal(await bucket.head(key),null);
 assert.equal(await count("ai_document_drafts"),0);assert.equal(await count("ai_document_export_jobs"),0);assert.equal(await count("ai_document_export_quota"),0);
 assert.deepEqual(await check(),{enabled:true,done:false},"orphan must prevent false erasure success");
 // Explicit synthetic removal simulates the outcome of a verified lifecycle
 // backstop; it does not test or configure a real R2 lifecycle policy.
 await bucket.delete(orphan);
 assert.deepEqual(await check(),{enabled:true,done:true});
 assert.ok(await bucket.head(otherKey));
 assert.equal(await count("ai_document_erasure_fences"),1);
 await bucket.delete(otherKey);
 assert.equal((await bucket.list()).objects.length,0);
}
async function qualifyCompatibleStaging(db,bucket){
 const now=Date.parse("2026-12-26T20:00:00Z");
 const clock=()=>now;
 const synthetic={...owner,tenant_id:"synthetic-compatible-tenant",user_id:"synthetic-compatible-owner",email:"pdf-tester@thebe.invalid"};
 let current=synthetic;
 const readCurrentAuth=async()=>current;
 const authDb={prepare(){throw Error("auth/budget D1 must not store documents")}};
 const env={APP_ENV:"staging",PUBLIC_ORIGIN:COMPATIBLE_STAGING_ORIGIN,
  DOCK_STAGING_PROVIDER:"openai-document",DOCK_DOCUMENT_WINDOW_DEADLINE:String(now+480000),
  DOCK_RESEARCH_FIXTURE_USER_ID:synthetic.user_id,DOCK_RESEARCH_FIXTURE_TENANT_ID:synthetic.tenant_id,
  AI_EXPORT_STAGING_DATABASE_ID:COMPATIBLE_STAGING_DATABASE,AI_EXPORT_STAGING_BUCKET:COMPATIBLE_STAGING_BUCKET,
  THEBE_AI_COMPATIBLE_STAGING_PDF_ENABLED:"true",THEBE_GENERAL_AI_ENABLED:"true",
  THEBE_GENERAL_AI_DOCUMENTS_ENABLED:"true",THEBE_GENERAL_AI_RESEARCH_ENABLED:"false",
  THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED:"true",THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED:"true",
  THEBE_AI_BUDGET_ENFORCEMENT_ENABLED:"true",THEBE_AI_BUDGET_RESERVATION_MICRO_USD:"100000",
  THEBE_GENERAL_AI_MODEL_PROVIDER:"openai",THEBE_GENERAL_AI_MODEL:"gpt-4.1-mini-2025-04-14",
  OPENAI_API_KEY:"synthetic-never-invoke",DB:authDb,AI_BUDGET_DB:authDb,AI_EXPORT_DB:db,EXPORTS:bucket,
  GENERAL_AI_RATE_LIMITER:{async limit(){return {success:true}}}};
 const prepare=(body={documentMode:true},changes={})=>prepareCompatibleStagingDocumentAuthoring({env,auth:synthetic,readCurrentAuth,clock,body,...changes});
 for(const changed of [
  {THEBE_AI_COMPATIBLE_STAGING_PDF_ENABLED:"false"},{APP_ENV:"production"},{PUBLIC_ORIGIN:PRODUCTION_PDF_ORIGIN},
  {AI_EXPORT_STAGING_DATABASE_ID:id},{AI_EXPORT_STAGING_BUCKET:PRODUCTION_EXPORT_BUCKET},
  {EVIDENCE:{}},{AI_EXPORT_DB:authDb},{THEBE_AI_BUDGET_ENFORCEMENT_ENABLED:"false"},
  {DOCK_DOCUMENT_WINDOW_DEADLINE:String(now)},{DOCK_DOCUMENT_WINDOW_DEADLINE:String(now+601000)}
 ]){
  assert.equal((await prepare(undefined,{env:{...env,...changed}})).status,404);
 }
 assert.equal((await prepare(undefined,{auth:{...synthetic,email:"real@example.com"}})).status,403);
 assert.equal((await prepare({documentMode:true,previousDocument:model})).status,400);
 const original=await prepare();
 assert.equal(original.ok,true);
 const ref=await original.source.save(model);
 const revised=await prepare({documentMode:true,previousDraft:ref});
 assert.equal(revised.previousDocument.title,model.title);
 const revisedRef=await revised.source.save({...model,title:"Synthetic revision"},ref);
 assert.equal(revisedRef.conversationId,ref.conversationId);
 const call=(origin=COMPATIBLE_STAGING_ORIGIN,path=COMPATIBLE_STAGING_PDF_PATH,csrf=synthetic.csrf_token)=>
  handleCompatibleStagingDraftPdf({env,clock,authenticate:readCurrentAuth,
   request:new Request(origin+path,{method:"POST",headers:{origin,"x-csrf-token":csrf,"content-type":"application/json"},body:JSON.stringify(revisedRef)})});
 assert.equal((await call(PRODUCTION_PDF_ORIGIN,PRODUCTION_PDF_PATH)).status,404);
 assert.equal((await call(undefined,undefined,"wrong")).status,403);
 const pdf=await call();
 assert.equal(pdf.status,200);
 assert.ok((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount()>0);
 assert.equal((await bucket.list()).objects.length,0);
 assert.equal((await db.prepare("SELECT count(*) AS n FROM ai_document_export_jobs").first()).n,0);
 current={...synthetic,tenant_id:foreign.tenant_id};
 assert.equal((await call()).status,403);
 current=synthetic;
 await db.prepare("DELETE FROM ai_document_drafts WHERE tenant_id=? AND actor_id=?").bind(synthetic.tenant_id,synthetic.user_id).run();
 await db.prepare("DELETE FROM ai_document_export_quota WHERE tenant_id=? AND actor_id=?").bind(synthetic.tenant_id,synthetic.user_id).run();
 assert.equal((await call()).status,404);
}

test("exact candidate schema and private-store lifecycle using offline SQLite and R2 fixture",async t=>{
 const sql=new DatabaseSync(":memory:"),objects=new Map();
 const db={prepare(query){const stmt=sql.prepare(query);const build=(args=[])=>({
  bind(...next){return build(next)},async first(){return stmt.get(...args)??null},async all(){return {success:true,results:stmt.all(...args)}},
  async run(){return {success:true,meta:{changes:Number(stmt.run(...args).changes)}}}});
  return build()},async batch(stmts){const result=[];for(const stmt of stmts)result.push(await stmt.run());return result}};
 const bucket={async put(key,value,opts={}){const bytes=typeof value==="string"?new TextEncoder().encode(value):new Uint8Array(value);objects.set(key,{key,bytes,customMetadata:opts.customMetadata??{}})},
  async head(key){return objects.get(key)??null},async get(key){const row=objects.get(key);return row?{...row,size:row.bytes.byteLength,arrayBuffer:async()=>row.bytes.buffer.slice(row.bytes.byteOffset,row.bytes.byteOffset+row.bytes.byteLength)}:null},
  async delete(key){objects.delete(key)},async list({prefix="",limit=1000}={}){const rows=[...objects.values()].filter(x=>x.key.startsWith(prefix));return {objects:rows.slice(0,limit),truncated:rows.length>limit}}};
 try{await qualify(db,bucket,t);await qualifyCompatibleStaging(db,bucket)}finally{sql.close()}
});
test("same exact qualification in disposable workerd D1/R2 emulation (offline CI gate)",{skip:process.env.THEBE_EXPORT_LOCAL_WORKER_QUALIFICATION!=="1",timeout:120000},async t=>{
 const {Miniflare,convertV4MiniflareOptions}=await import("miniflare");
 const opts=convertV4MiniflareOptions({host:"127.0.0.1",port:0,cf:false,modules:true,script:"export default {fetch(){return new Response('offline qualification only')}}",
  compatibilityDate:"2026-09-03",d1Databases:{AI_EXPORT_DB:"synthetic-local-export-db"},r2Buckets:{EXPORTS:"synthetic-local-export-bucket"}});
 opts.telemetry={enabled:false};
 const mf=new Miniflare(opts);
 try{
  const db=await mf.getD1Database("AI_EXPORT_DB"),bucket=await mf.getR2Bucket("EXPORTS");
  await qualify(db,bucket,t);
  await qualifyCompatibleStaging(db,bucket);
 }finally{await mf.dispose()}
});
