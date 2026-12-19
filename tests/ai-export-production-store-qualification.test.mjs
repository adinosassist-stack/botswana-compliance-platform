/** Offline only. No remote Cloudflare identifiers, tokens, provider calls,
 * migrations or deployment. The optional workerd test uses disposable local
 * D1/R2 bindings, not the existing live staging schema. */
import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {unstable_splitSqlQuery} from "wrangler";
import {createProductionDocumentSource,PRODUCTION_PDF_ORIGIN,PRODUCTION_PDF_PATH,PRODUCTION_EXPORT_BUCKET} from "../cloudflare/src/ai-export-production-draft-source.js";
import {handleProductionDraftPdf} from "../server/ai-export-production-draft-download.js";
import {checkpointProductionDocumentErasure} from "../cloudflare/src/ai-export-production-erasure.js";
import {sweepProductionDocumentRetention} from "../cloudflare/src/ai-export-production-retention.js";
import {PDFDocument} from "pdf-lib";
const schema=readFileSync(new URL("../docs/ai-export-production-schema-candidate.sql",import.meta.url),"utf8");
const digest="b6c81a56bea6fee2d454f08d6f97418e67d14350069b91dbfab5b9e3e914d398";
const model={documentType:"letter",title:"Šoma — Āfrika",recipient:"Mma Môtshabi",language:"en",blocks:[{type:"paragraph",text:"Synthetic Łódź draft."}],references:[]};
const owner={tenant_id:"synthetic-qualify-one",user_id:"synthetic-owner",role:"owner",csrf_token:"synthetic-csrf"};
const foreign={...owner,tenant_id:"synthetic-qualify-two"};
const id="11111111-2222-4333-8444-555555555555";
async function qualify(db,bucket){
 assert.equal(createHash("sha256").update(schema).digest("hex"),digest);
 const statements=unstable_splitSqlQuery(schema);
 assert.equal(statements.length,14);
 // Use the pinned Wrangler parser, including complete BEGIN/END triggers.
 for(let pass=0;pass<2;pass++){
  // Prepare each statement only after its dependencies exist; the same
  // sequence is reproducible on a fresh dedicated database.
  for(const statement of statements)assert.equal((await db.prepare(statement).run()).success,true);
 }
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
 const initial=await source(owner).save(model);
 const revision=await source(owner).save({...model,title:"Revised Šoma"},initial);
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
test("exact candidate schema and private-store lifecycle using offline SQLite and R2 fixture",async()=>{
 const sql=new DatabaseSync(":memory:"),objects=new Map();
 const db={prepare(query){const stmt=sql.prepare(query);const build=(args=[])=>({
  bind(...next){return build(next)},async first(){return stmt.get(...args)??null},async all(){return {success:true,results:stmt.all(...args)}},
  async run(){return {success:true,meta:{changes:Number(stmt.run(...args).changes)}}}});
  return build()},async batch(stmts){const result=[];for(const stmt of stmts)result.push(await stmt.run());return result}};
 const bucket={async put(key,value,opts={}){const bytes=typeof value==="string"?new TextEncoder().encode(value):new Uint8Array(value);objects.set(key,{key,bytes,customMetadata:opts.customMetadata??{}})},
  async head(key){return objects.get(key)??null},async get(key){const row=objects.get(key);return row?{...row,size:row.bytes.byteLength,arrayBuffer:async()=>row.bytes.buffer.slice(row.bytes.byteOffset,row.bytes.byteOffset+row.bytes.byteLength)}:null},
  async delete(key){objects.delete(key)},async list({prefix="",limit=1000}={}){const rows=[...objects.values()].filter(x=>x.key.startsWith(prefix));return {objects:rows.slice(0,limit),truncated:rows.length>limit}}};
 try{await qualify(db,bucket)}finally{sql.close()}
});
test("same exact qualification in disposable workerd D1/R2 emulation (offline CI gate)",{skip:process.env.THEBE_EXPORT_LOCAL_WORKER_QUALIFICATION!=="1",timeout:120000},async()=>{
 const {Miniflare,convertV4MiniflareOptions}=await import("miniflare");
 const opts=convertV4MiniflareOptions({host:"127.0.0.1",port:0,cf:false,modules:true,script:"export default {fetch(){return new Response('offline qualification only')}}",
  compatibilityDate:"2026-09-03",d1Databases:{AI_EXPORT_DB:"synthetic-local-export-db"},r2Buckets:{EXPORTS:"synthetic-local-export-bucket"}});
 opts.telemetry={enabled:false};
 const mf=new Miniflare(opts);
 try{await qualify(await mf.getD1Database("AI_EXPORT_DB"),await mf.getR2Bucket("EXPORTS"))}finally{await mf.dispose()}
});
