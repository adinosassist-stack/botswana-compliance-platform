import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {PDFDocument} from "pdf-lib";
import {rehearsePrivateStagingPdf} from "../server/ai-export-staging-pdf-acceptance.js";
import hostedBackend from "../cloudflare/src/ai-export-staging-dock-backend.js";
import {renderAiPdf} from "../server/ai-export-pdf-renderer.js";
const ddl=readFileSync(new URL("../docs/ai-export-d1-schema-candidate.sql",import.meta.url),"utf8");
function environment({corruptRead=false,failDelete=false}={}){
 const engine=new DatabaseSync(":memory:");engine.exec(ddl);
 const db={prepare(sql){const stmt=engine.prepare(sql);return {bind(...params){return {
  async run(){return {success:true,meta:{changes:stmt.run(...params).changes}}},
  async first(){return stmt.get(...params)??null}
 }}}}};
 const objects=new Map([["unrelated-object",{bytes:Buffer.from("preserve"),customMetadata:{}}]]);
 let rendered=null,writes=0;
 const bucket={
  async put(key,bytes,opts){writes++;rendered=Buffer.from(bytes);objects.set(key,{bytes:Buffer.from(bytes),customMetadata:opts.customMetadata})},
  async head(key){const o=objects.get(key);return o?{customMetadata:o.customMetadata}:null},
  async get(key){const o=objects.get(key);if(!o)return null;const bytes=Buffer.from(o.bytes);if(corruptRead)bytes[0]^=1;return {size:bytes.length,customMetadata:o.customMetadata,arrayBuffer:async()=>bytes}},
  async delete(key){if(failDelete)throw Error("delete unavailable");objects.delete(key)}
 };
 const env={APP_ENV:"staging",AI_EXPORT_STAGING_ACCEPTANCE_ENABLED:"true",AI_EXPORT_STAGING_DATABASE_ID:"ee6ddc6b-9de7-43f5-97e8-39442f1d1135",AI_EXPORT_STAGING_BUCKET:"bw-ai-exports-staging",AI_EXPORT_DB:db,EXPORTS:bucket};
 return {engine,env,objects,writes:()=>writes,rendered:()=>rendered,rows:()=>engine.prepare("SELECT COUNT(*) AS n FROM ai_document_export_jobs").get().n};
}
test("real PDF bytes, SQLite metadata, private mock R2 and exact synthetic cleanup",async()=>{
 const f=environment();try{
  const result=await rehearsePrivateStagingPdf({env:f.env,authorized:true});
  assert.deepEqual(result,{ok:true,stagingOnly:true,syntheticOnly:true,pdfRoundtrip:true,tenantActorIsolation:true,revocation:true,expiry:true,cleanup:true,productionReady:false});
  assert.equal(f.writes(),1);assert.equal(f.rows(),0);
  assert.deepEqual([...f.objects.keys()],["unrelated-object"]);
  const pdf=await PDFDocument.load(f.rendered());assert.equal(pdf.getPageCount(),1);
 }finally{f.engine.close()}
});
test("default-off and incorrect binding identities fail without mutation",async()=>{
 const f=environment();try{
  for(const patch of [{APP_ENV:"production"},{AI_EXPORT_STAGING_ACCEPTANCE_ENABLED:"false"},{AI_EXPORT_STAGING_DATABASE_ID:"8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce"},{AI_EXPORT_STAGING_BUCKET:"evidence"},{DB:f.env.AI_EXPORT_DB},{EVIDENCE:f.env.EXPORTS},{EXPORTS:null}]){
   assert.equal((await rehearsePrivateStagingPdf({env:{...f.env,...patch},authorized:true})).ok,false);
  }
  assert.equal((await rehearsePrivateStagingPdf({env:f.env})).ok,false);
  assert.equal(f.writes(),0);assert.equal(f.rows(),0);
 }finally{f.engine.close()}
});
test("corrupted read fails closed and cleans exact fixture; failed cleanup stays a blocker",async()=>{
 const a=environment({corruptRead:true}),b=environment({failDelete:true});
 try{
  assert.equal((await rehearsePrivateStagingPdf({env:a.env,authorized:true})).ok,false);
  assert.equal(a.rows(),0);assert.deepEqual([...a.objects.keys()],["unrelated-object"]);
  const result=await rehearsePrivateStagingPdf({env:b.env,authorized:true});
  assert.equal(result.ok,false);assert.equal(result.reason,"synthetic_cleanup_not_verified");assert.equal(b.rows(),1);
  assert.equal(b.objects.has("unrelated-object"),true);
 }finally{a.engine.close();b.engine.close()}
});
test("PDF-only renderer retains supported pula amounts and fails closed for unsupported Unicode",async()=>{
 const model={title:"Budget P 125",blocks:[{type:"paragraph",text:"Monthly cost P 100"}],references:[]};
 const pdf=await PDFDocument.load(await renderAiPdf(model));assert.equal(pdf.getPageCount(),1);
 await assert.rejects(renderAiPdf({...model,title:"Pula ₱"}),/pdf_unicode_font_required/);
});

test("PDF supports Latin accents, common smart punctuation and multiline content without a new dependency",async()=>{
 const model={title:"Tshénolo – proposal",blocks:[{type:"paragraph",text:"Café • P5,200\nŠešego and “quoted” words.\nCafe\u0301"}],references:[]};
 const bytes=await renderAiPdf(model);
 assert.equal((await PDFDocument.load(bytes)).getPageCount(),1);
 for(const title of ["Unsupported ₱","Unsupported 中文","Unsupported 🙂"])
  await assert.rejects(renderAiPdf({...model,title}),/pdf_unicode_font_required/);
});


test("hosted document backend independently rejects expired, foreign or non-owner sessions before provider work",async()=>{
 const user="dock-fixture-"+"a".repeat(32)+"-user",tenant=user.replace(/-user$/,"-tenant");
 let reads=0;
 const csrf="b".repeat(64);
 const fixture={user_id:user,tenant_id:tenant,role:"owner",email:"synthetic@example.invalid",csrf_token:csrf};
 const env={APP_ENV:"staging",DOCK_STAGING_PROVIDER:"openai-document",
  THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED:"true",THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED:"true",
  THEBE_GENERAL_AI_ENABLED:"true",DOCK_DOCUMENT_WINDOW_DEADLINE:String(Date.now()+300000),
  DOCK_RESEARCH_FIXTURE_USER_ID:user,DOCK_RESEARCH_FIXTURE_TENANT_ID:tenant,SESSION_SECRET:"s".repeat(64)};
 const withFixture=row=>({...env,DB:{prepare:()=>({bind:()=>({first:async()=>{reads++;return row}})})}});
 const request=(path="/api/ai/general",token=csrf)=>new Request("https://ai-staging.thebedesk.com"+path,{
  method:"GET",headers:{cookie:"__Host-bw_session="+"c".repeat(64),"x-csrf-token":token}});
 for(const path of ["/api/ai/general","/api/ai/exports/staging-pdf"]){
  assert.equal((await hostedBackend.fetch(request(path),{...withFixture(fixture),DOCK_DOCUMENT_WINDOW_DEADLINE:String(Date.now()-1)})).status,404);
 }
 assert.equal(reads,0);
 for(const row of [null,{...fixture,user_id:"other"},{...fixture,tenant_id:"other"},{...fixture,email:"real@example.com"},{...fixture,role:"member"}]){
  assert.equal((await hostedBackend.fetch(request(),withFixture(row))).status,403);
 }
 assert.equal((await hostedBackend.fetch(request("/api/ai/general","wrong"),withFixture(fixture))).status,403);
 // A valid synthetic session passes the outer guard, but GET cannot call a provider.
 assert.equal((await hostedBackend.fetch(request(),withFixture(fixture))).status,405);
});
