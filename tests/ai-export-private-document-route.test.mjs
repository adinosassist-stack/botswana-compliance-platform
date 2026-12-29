import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {qualifyPrivateDocumentRoute} from "../scripts/qualify-ai-export-private-document-route.mjs";
async function run({liveProvider=false,modelKey}={}){
 const sqlite=new DatabaseSync(":memory:");
 const blobs=new Map();
 for(const path of ["../docs/ai-export-d1-schema-candidate.sql","../docs/ai-export-staging-draft-schema-candidate.sql"])sqlite.exec(readFileSync(new URL(path,import.meta.url),"utf8"));
 const db={prepare(sql){
  const stmt=sqlite.prepare(sql);
  return {bind(...args){return {
   async first(){return stmt.get(...args)??null},
   async run(){return {success:true,meta:{changes:stmt.run(...args).changes}}}
  }}};
 }};
 const objects={
  async put(key,bytes,opts){blobs.set(key,{bytes:Buffer.from(bytes),customMetadata:opts.customMetadata})},
  async get(key){const b=blobs.get(key);return b?{size:b.bytes.length,customMetadata:b.customMetadata,arrayBuffer:async()=>b.bytes}:null},
  async head(key){return blobs.get(key)??null},
  async delete(key){blobs.delete(key)}
 };
 try{
  const result=await qualifyPrivateDocumentRoute({db,objects,liveProvider,modelKey,
   observeDraft:async({tenantId,actorId,conversationId,messageId})=>assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM ai_document_drafts_staging WHERE tenant_id=? AND actor_id=? AND conversation_id=? AND message_id=?").get(tenantId,actorId,conversationId,messageId).n,1),
   observeExport:async({id,tenantId,actorId})=>assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM ai_document_export_jobs WHERE id=? AND tenant_id=? AND actor_id=?").get(id,tenantId,actorId).n,1),
   observeObject:async key=>assert.ok(blobs.has(key))
  });
  assert.equal(result.ok,true);assert.equal(result.modelStubbed,!liveProvider);assert.equal(result.liveProviderVerified,liveProvider);assert.equal(result.hostedBrowser,false);
 }finally{
  try{
   assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM ai_document_drafts_staging").get().n,0);
   assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM ai_document_export_jobs").get().n,0);
   assert.equal(blobs.size,0);
  }finally{sqlite.close()}
 }
}
test("actual staging entry and relay compose with saved versions and PDF storage, then clean exact synthetic scope",()=>run());
test("live provider mode uses actual OpenAI adapter and atomic budget; mocked HTTP only in offline CI",async t=>{
 let calls=0;
 const original={documentType:"proposal",title:"Delivery proposal",recipient:"",date:"",subject:"",language:"en",blocks:[{type:"paragraph",text:"Delivery for P4,500. [Company name]"}],references:[]};
 const revised={...original,blocks:[{type:"paragraph",text:"Example Test Trading provides delivery services for P5,200."}]};
 t.mock.method(globalThis,"fetch",async(url,options)=>{
  assert.equal(url,"https://api.openai.com/v1/chat/completions");
  assert.equal(options.method,"POST");
  const req=JSON.parse(options.body);
  assert.equal(req.model,"gpt-4.1-mini-2025-04-14");assert.equal(req.store,false);assert.equal(req.max_tokens,1200);
  assert.equal(req.response_format.json_schema.strict,true);
  calls++;
  if(calls===2)assert.deepEqual(JSON.parse(req.messages.at(-1).content).previousDocument,original);
  return Response.json({choices:[{message:{content:JSON.stringify({answer:"Here is your draft.",document:calls===1?original:revised})}}],usage:{prompt_tokens:100,completion_tokens:100}});
 });
 await run({liveProvider:true,modelKey:"synthetic-offline-credential-not-real"});
 assert.equal(calls,2);
});
test("live mode rejects missing credential and stub mode rejects unsolicited credential before accessing bindings",async()=>{
 await assert.rejects(qualifyPrivateDocumentRoute({liveProvider:true}),/credential required/);
 await assert.rejects(qualifyPrivateDocumentRoute({modelKey:"synthetic"}),/explicit live mode/);
});

for(const [status,outcome] of [[401,"credential_or_permission"],[429,"quota_or_rate_limit"],[503,"provider_service_error"],[null,"transport_failure"],[200,"http_success"]]){
 test("live diagnostics classify "+outcome+" without leaking provider payload or retrying",async t=>{
  let calls=0;
  const sensitive="SYNTHETIC_PRIVATE_PROVIDER_PAYLOAD";
  const mocked=t.mock.method(globalThis,"fetch",async()=>{
   calls++;
   if(status===null)throw Error(sensitive);
   if(status===200)return Response.json({choices:[{message:{content:sensitive}}],usage:{prompt_tokens:100,completion_tokens:100}});
   return Response.json({error:{message:sensitive}},{status});
  });
  const before=globalThis.fetch;
  await assert.rejects(run({liveProvider:true,modelKey:"synthetic-offline-credential-not-real"}),err=>{
   assert.ok(err.message.startsWith("private_document_creation_failed "));
   assert.ok(!err.message.includes(sensitive));
   assert.ok(!err.message.includes("synthetic-offline-credential-not-real"));
   const detail=JSON.parse(err.message.slice("private_document_creation_failed ".length));
   assert.equal(detail.status,503);
   assert.deepEqual(detail.provider,{attempts:1,httpStatus:status,outcome});
   assert.ok(["model_unavailable","document_generation_failed","ai_provider_unavailable","staging_auth_unavailable"].includes(detail.routeError));
   return true;
  });
  assert.equal(globalThis.fetch,before);
  assert.equal(calls,1);
  assert.equal(mocked.mock.callCount(),1);
 });
}
