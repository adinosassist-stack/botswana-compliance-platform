import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {createStagingDocumentSource} from "../cloudflare/src/ai-export-staging-draft-source.js";
import {handleGeneralAiRoute} from "../cloudflare/src/general-ai-route.js";
const ddl=readFileSync(new URL("../docs/ai-export-staging-draft-schema-candidate.sql",import.meta.url),"utf8");
const auth={tenant_id:"synthetic-t",user_id:"synthetic-a",email:"owner@example.invalid",csrf_token:"csrf"};
const draft={documentType:"proposal",title:"Delivery proposal",recipient:"",date:"",subject:"",language:"en",blocks:[{type:"paragraph",text:"Delivery for P4,500."}],references:[]};
const revised={...draft,blocks:[{type:"paragraph",text:"Example Test Trading delivers for P5,200."}]};
function fixture(){
 const sqlite=new DatabaseSync(":memory:");sqlite.exec(ddl);
 const db={
  prepare(sql){
   const stmt=sqlite.prepare(sql);
   return {
    bind(...params){
     return {
      async first(){return stmt.get(...params)??null},
      async run(){return {success:true,meta:{changes:stmt.run(...params).changes}}}
     };
    }
   };
  }
 };
 const env={APP_ENV:"staging",THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED:"true",AI_EXPORT_STAGING_DATABASE_ID:"ee6ddc6b-9de7-43f5-97e8-39442f1d1135",DOCK_RESEARCH_FIXTURE_TENANT_ID:auth.tenant_id,DOCK_RESEARCH_FIXTURE_USER_ID:auth.user_id,AI_EXPORT_DB:db};
 return {env,sqlite};
}
test("server-owned immutable revisions, tenant/actor isolation and expiry",async()=>{
 const {env,sqlite}=fixture();let now=1000;
 try{
  const source=createStagingDocumentSource({env,auth,clock:()=>now});
  const first=await source.save(draft),second=await source.save(revised,first);
  assert.equal(second.conversationId,first.conversationId);assert.notEqual(second.messageId,first.messageId);
  assert.deepEqual(await source.read(first.conversationId,first.messageId),draft);
  assert.deepEqual(await source.read(second.conversationId,second.messageId),revised);
  assert.equal(await source.read("other",first.messageId),null);
  assert.equal(await source.read(first.conversationId,"../bad"),null);
  assert.throws(()=>createStagingDocumentSource({env,auth:{...auth,user_id:"other"}}),/isolated_synthetic/);
  assert.throws(()=>createStagingDocumentSource({env:{...env,APP_ENV:"production"},auth}),/isolated_synthetic/);
  assert.throws(()=>createStagingDocumentSource({env:{...env,DB:env.AI_EXPORT_DB},auth}),/isolated_synthetic/);
  assert.throws(()=>createStagingDocumentSource({env,auth:{...auth,email:"real@example.com"}}),/isolated_synthetic/);
  assert.equal(sqlite.prepare("SELECT previous_message_id FROM ai_document_drafts_staging WHERE message_id=?").get(second.messageId).previous_message_id,first.messageId);
  now+=3600001;
  assert.equal(await source.read(first.conversationId,first.messageId),null);
  await assert.rejects(source.save(revised,first),/draft_not_found/);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM ai_document_drafts_staging").get().n,2);
 }finally{sqlite.close()}
});
test("existing authenticated chat route saves provider result and revises only from server source",async()=>{
 const {env,sqlite}=fixture();let calls=0;
 const origin="https://ai-staging.example.test";
 const settings={...env,PUBLIC_ORIGIN:origin,THEBE_GENERAL_AI_ENABLED:"true",THEBE_GENERAL_AI_DOCUMENTS_ENABLED:"true",
  THEBE_GENERAL_AI_MODEL_PROVIDER:"workers-ai",THEBE_AI_BUDGET_ENFORCEMENT_ENABLED:"true",THEBE_AI_BUDGET_RESERVATION_MICRO_USD:"100",
  GENERAL_AI_RATE_LIMITER:{limit:async()=>({success:true})},
  AI_BUDGET_DB:{prepare:()=>({bind:()=>({run:async()=>({success:true})})})},
  AI:{run:async(model,input)=>{calls++;const context=JSON.parse(input.messages.at(-1).content);if(calls===2)assert.deepEqual(context.previousDocument,draft);
   return {response:{answer:"Here is your draft.",document:calls===1?draft:revised},usage:{prompt_tokens:20,completion_tokens:10}}}}
 };
 const call=(body,actor=auth,csrf="csrf")=>handleGeneralAiRoute({request:new Request(origin+"/api/ai/general",{method:"POST",headers:{origin,"x-csrf-token":csrf,"content-type":"application/json"},body:JSON.stringify({...body,documentMode:true})}),path:"/api/ai/general",env:settings,auth:actor});
 try{
  const response=await call({question:"Draft a delivery proposal for P4,500."});
  assert.equal(response.status,200);const first=await response.json();assert.deepEqual(first.document,draft);assert.ok(first.draftRef?.messageId);
  assert.equal((await call({question:"Revise the proposal.",previousDocument:draft})).status,400);
  assert.equal((await call({question:"Revise the proposal.",previousDraft:{conversationId:"foreign",messageId:first.draftRef.messageId}})).status,404);
  assert.equal((await call({question:"Revise the proposal.",previousDraft:first.draftRef},{...auth,user_id:"other"})).status,503);
  assert.equal((await call({question:"Revise the proposal.",previousDraft:first.draftRef},auth,"wrong")).status,403);
  assert.equal(calls,1);
  const next=await call({question:"Change the price to P5,200 and add Example Test Trading.",previousDraft:first.draftRef});
  assert.equal(next.status,200);const second=await next.json();assert.deepEqual(second.document,revised);
  assert.equal(first.draftRef.conversationId,second.draftRef.conversationId);assert.notEqual(first.draftRef.messageId,second.draftRef.messageId);
  assert.equal(calls,2);assert.equal(sqlite.prepare("SELECT count(*) AS n FROM ai_document_drafts_staging").get().n,2);
 }finally{sqlite.close()}
});
