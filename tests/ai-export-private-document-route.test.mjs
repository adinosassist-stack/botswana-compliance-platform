import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {qualifyPrivateDocumentRoute} from "../scripts/qualify-ai-export-private-document-route.mjs";
test("actual staging entry and relay compose with saved versions and PDF storage, then clean exact synthetic scope",async()=>{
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
  const result=await qualifyPrivateDocumentRoute({db,objects,
   observeDraft:async({tenantId,actorId,conversationId,messageId})=>assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM ai_document_drafts_staging WHERE tenant_id=? AND actor_id=? AND conversation_id=? AND message_id=?").get(tenantId,actorId,conversationId,messageId).n,1),
   observeExport:async({id,tenantId,actorId})=>assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM ai_document_export_jobs WHERE id=? AND tenant_id=? AND actor_id=?").get(id,tenantId,actorId).n,1),
   observeObject:async key=>assert.ok(blobs.has(key))
  });
  assert.equal(result.ok,true);assert.equal(result.modelStubbed,true);assert.equal(result.hostedBrowser,false);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM ai_document_drafts_staging").get().n,0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM ai_document_export_jobs").get().n,0);
  assert.equal(blobs.size,0);
 }finally{sqlite.close()}
});
