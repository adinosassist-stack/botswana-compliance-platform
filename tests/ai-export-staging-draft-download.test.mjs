import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {PDFDocument} from "pdf-lib";
import {createStagingDocumentSource} from "../cloudflare/src/ai-export-staging-draft-source.js";
import {handleStagingDraftPdf} from "../server/ai-export-staging-draft-download.js";
const origin="https://ai-staging.thebedesk.com";
const auth={tenant_id:"synthetic-t",user_id:"synthetic-a",email:"owner@example.invalid",csrf_token:"csrf"};
const document={documentType:"proposal",title:"Delivery proposal",recipient:"",date:"",subject:"",language:"en",blocks:[{type:"paragraph",text:"Delivery for P5,200."}],references:[]};
async function fixture({failDelete=false}={}){
 const sqlite=new DatabaseSync(":memory:");
 for(const path of ["../docs/ai-export-d1-schema-candidate.sql","../docs/ai-export-staging-draft-schema-candidate.sql"])sqlite.exec(readFileSync(new URL(path,import.meta.url),"utf8"));
 const db={prepare(sql){
  const stmt=sqlite.prepare(sql);
  return {bind(...params){return {
   async first(){return stmt.get(...params)??null},
   async run(){return {success:true,meta:{changes:stmt.run(...params).changes}}}
  }}};
 }};
 const blobs=new Map();let active=true,writes=0,reads=0;
 const env={APP_ENV:"staging",THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED:"true",THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED:"true",THEBE_GENERAL_AI_DOCUMENTS_ENABLED:"true",AI_EXPORT_STAGING_DATABASE_ID:"ee6ddc6b-9de7-43f5-97e8-39442f1d1135",AI_EXPORT_STAGING_BUCKET:"bw-ai-exports-staging",DOCK_RESEARCH_FIXTURE_TENANT_ID:auth.tenant_id,DOCK_RESEARCH_FIXTURE_USER_ID:auth.user_id,AI_EXPORT_DB:db,PUBLIC_ORIGIN:origin,GENERAL_AI_RATE_LIMITER:{limit:async()=>({success:true})},EXPORTS:{
  async put(key,bytes,opts){writes++;blobs.set(key,{bytes:Buffer.from(bytes),customMetadata:opts.customMetadata})},
  async head(key){return blobs.get(key)??null},
  async get(key){reads++;const item=blobs.get(key);return item?{size:item.bytes.length,customMetadata:item.customMetadata,arrayBuffer:async()=>item.bytes}:null},
  async delete(key){if(failDelete)throw Error("cleanup failure");blobs.delete(key)}
 }};
 const ref=await createStagingDocumentSource({env,auth}).save(document);
 const call=(body=ref,overrides={},headers={},authenticate=async()=>active?auth:null)=>handleStagingDraftPdf({request:new Request(origin+"/api/ai/exports/staging-pdf",{method:"POST",headers:{origin,"x-csrf-token":"csrf","content-type":"application/json",...headers},body:JSON.stringify(body)}),env:{...env,...overrides},authenticate});
 return {sqlite,env,ref,call,blobs,writes:()=>writes,reads:()=>reads,revoke:()=>{active=false}};
}
test("authenticated synthetic draft produces a real PDF and cleans only its export job/blob",async()=>{
 const f=await fixture();
 try{
  f.blobs.set("unrelated",{customMetadata:{}});
  const r=await f.call();
  assert.equal(r.status,200);assert.equal(r.headers.get("content-type"),"application/pdf");
  assert.equal(r.headers.get("cache-control"),"private, no-store");
  assert.match(r.headers.get("content-disposition"),/attachment/);
  assert.equal((await PDFDocument.load(await r.arrayBuffer())).getPageCount(),1);
  assert.equal(f.writes(),1);assert.equal(f.reads(),1);
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM ai_document_export_jobs").get().n,0);
  assert.deepEqual([...f.blobs.keys()],["unrelated"]);
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM ai_document_drafts_staging").get().n,1);
 }finally{f.sqlite.close()}
});
test("disabled, foreign, forged, expired or revoked source cannot export",async()=>{
 const f=await fixture();
 try{
  assert.equal((await f.call(f.ref,{APP_ENV:"production"})).status,404);
  assert.equal((await f.call({...f.ref,content:"forged"})).status,400);
  assert.equal((await f.call({...f.ref,conversationId:"foreign"})).status,404);
  assert.equal((await f.call(f.ref,{},{"x-csrf-token":"bad"})).status,403);
  assert.equal((await f.call(f.ref,{}, {},async()=>({...auth,user_id:"other"}))).status,403);
  assert.equal((await f.call(f.ref,{GENERAL_AI_RATE_LIMITER:{limit:async()=>({success:false})}})).status,429);
  f.revoke();assert.equal((await f.call()).status,403);
  assert.equal(f.writes(),0);
 }finally{f.sqlite.close()}
});
test("failed cleanup denies file delivery",async()=>{
 const f=await fixture({failDelete:true});
 try{
  const r=await f.call();assert.equal(r.status,503);
  assert.equal((await r.json()).error,"synthetic_cleanup_not_verified");
  assert.equal(f.writes(),1);
 }finally{f.sqlite.close()}
});
