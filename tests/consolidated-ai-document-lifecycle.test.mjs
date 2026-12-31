import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {checkpointProductionDocumentErasure} from "../cloudflare/src/ai-export-production-erasure.js";
import {sweepProductionDocumentRetention} from "../cloudflare/src/ai-export-production-retention.js";
import {productionExportStorageReady,PRODUCTION_EXPORT_BUCKET,PRODUCTION_EXPORT_DATABASE} from "../cloudflare/src/ai-export-production-storage-profile.js";
const now=Date.UTC(2026,11,31,12), schema=readFileSync(new URL("../docs/ai-export-production-schema-candidate.sql",import.meta.url),"utf8");
function fixture(){
 const sql=new DatabaseSync(":memory:");sql.exec(schema);
 const db={prepare(q){return {bind(...args){return {first:async()=>sql.prepare(q).get(...args)??null,all:async()=>({success:true,results:sql.prepare(q).all(...args)}),run:async()=>({success:true,meta:{changes:Number(sql.prepare(q).run(...args).changes)}})}}}}};
 const objects=new Map();
 const bucket={put(){},get(){},head:async k=>objects.get(k)??null,delete:async k=>{objects.delete(k)},list:async({prefix})=>{const keys=[...objects.keys()].filter(k=>k.startsWith(prefix));return {objects:keys.slice(0,1).map(key=>({key})),truncated:keys.length>1}}};
 const env={APP_ENV:"production",PUBLIC_ORIGIN:"https://thebedesk.com",AI_EXPORT_PRODUCTION_DATABASE_ID:PRODUCTION_EXPORT_DATABASE,AI_EXPORT_PRODUCTION_BUCKET:PRODUCTION_EXPORT_BUCKET,DB:{prepare(){assert.fail("core store must not be queried")}},AI_EXPORT_DB:db,EVIDENCE:{},EXPORTS:bucket,THEBE_AI_PRODUCTION_RETENTION_ENABLED:"true"};
 return {sql,env,objects};
}
test("core-only and wrong identity fail without touching storage",async()=>{
 const core={APP_ENV:"production",PUBLIC_ORIGIN:"https://thebedesk.com",THEBE_AI_EXPORTS_ENABLED:"false"};
 assert.deepEqual(await checkpointProductionDocumentErasure({env:core,tenantId:"target"}),{enabled:false,done:true});
 assert.deepEqual(await sweepProductionDocumentRetention({env:core}),{enabled:false});
 const {sql,env}=fixture();try{
 assert.equal(productionExportStorageReady(env),true);
 for(const wrong of [{AI_EXPORT_PRODUCTION_DATABASE_ID:"8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce"},{AI_EXPORT_PRODUCTION_DATABASE_ID:"ee6ddc6b-9de7-43f5-97e8-39442f1d1135"},{AI_EXPORT_PRODUCTION_DATABASE_ID:"d0d6f2b3-6aec-4b72-8a56-dff8de90b9b6"},{AI_EXPORT_PRODUCTION_BUCKET:"other"},{AI_EXPORT_DB:env.DB},{EXPORTS:env.EVIDENCE},{APP_ENV:"staging"}]){
 const bad={...env,...wrong};assert.equal(productionExportStorageReady(bad),false);
 assert.deepEqual(await sweepProductionDocumentRetention({env:bad}),{enabled:false});
 await assert.rejects(checkpointProductionDocumentErasure({env:bad,tenantId:"target"}),/ai_document_erasure_unverified/);
 }
 assert.equal(sql.prepare("SELECT count(*) n FROM ai_document_erasure_fences").get().n,0);
 }finally{sql.close()}
});
test("fence preserves scoped writes, waits for drain, and retains other tenant",async()=>{
 const {sql,env,objects}=fixture();try{
 const add=sql.prepare("INSERT INTO ai_document_drafts VALUES(?,?,?,?,NULL,'{}',?,?)");
 add.run("target","actor","c","m",now-7200000,now-3600000);add.run("other","actor","c","m",now,now+3600000);
 assert.deepEqual(await checkpointProductionDocumentErasure({env,tenantId:"target",clock:()=>now}),{enabled:true,done:false});
 assert.throws(()=>add.run("target","actor","c","new",now,now+3600000),/document_tenant_erasure_fenced/);
 assert.equal((await checkpointProductionDocumentErasure({env,tenantId:"target",clock:()=>now+660000})).done,false);
 const key="ai-exports/target/orphan";objects.set(key,{});
 const result=await sweepProductionDocumentRetention({env,clock:()=>now+660000});assert.equal(result.drafts,1);
 assert.equal((await checkpointProductionDocumentErasure({env,tenantId:"target",clock:()=>now+660000})).done,false);
 objects.delete(key);assert.equal((await checkpointProductionDocumentErasure({env,tenantId:"target",clock:()=>now+660000})).done,true);
 assert.equal(sql.prepare("SELECT tenant_id FROM ai_document_drafts").get().tenant_id,"other");
 assert.equal(sql.prepare("SELECT fenced_at FROM ai_document_erasure_fences").get().fenced_at,now);
 }finally{sql.close()}
});
test("retention verifies exact object metadata and never deletes a mismatched object",async()=>{
 const {sql,env,objects}=fixture();try{
 const id="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",key="ai-exports/target/"+id,expired=now-120000;
 sql.prepare("INSERT INTO ai_document_export_jobs VALUES(?,?,?,?,?,?,'pdf','letter','completed',?,?,?)").run(id,"target","actor","c","m","hash",key,expired-3600000,expired);
 objects.set(key,{customMetadata:{expiresAt:"wrong",sha256:"a".repeat(64)}});
 await assert.rejects(sweepProductionDocumentRetention({env,clock:()=>now}),/retention_cleanup_not_verified/);
 assert.equal(objects.has(key),true);
 assert.equal(sql.prepare("SELECT count(*) n FROM ai_document_export_jobs").get().n,1);
 objects.set(key,{customMetadata:{expiresAt:String(expired),sha256:"a".repeat(64)}});
 assert.equal((await sweepProductionDocumentRetention({env,clock:()=>now})).jobs,1);
 assert.equal(objects.has(key),false);
 }finally{sql.close()}
});
test("both deletion guards precede Vendor/core or report purges, and scheduler preserves original delegate",()=>{
 const worker=readFileSync(new URL("../cloudflare/src/worker.js",import.meta.url),"utf8");
 const start=worker.indexOf("async function finalizeTenantDeletion("),middle=worker.indexOf("async function processDeletionRequest(",start),end=worker.indexOf("async function sha256ArrayBuffer(",middle);
 for(const [segment,purge] of [[worker.slice(start,middle),"vendorRetailPurgeStatements"],[worker.slice(middle,end),"purgeDailyReportAttachments"]]){
 const hold=segment.indexOf("await activeLegalHold"),guard=segment.indexOf("await guardTenantDocumentErasure"),next=segment.indexOf(purge);
 assert.ok(hold>=0&&guard>hold&&next>guard);
 }
 const entry=readFileSync(new URL("../cloudflare/src/production-entry.js",import.meta.url),"utf8");
 const scheduled=entry.slice(entry.indexOf("async scheduled("));
 assert.match(scheduled,/THEBE_AI_PRODUCTION_RETENTION_ENABLED==="true"/);
 assert.ok(scheduled.indexOf("sweepProductionDocumentRetention")<scheduled.indexOf("return worker.scheduled"));
});

test("extracted historical finalizer executes the real document checkpoint before any core purge",async()=>{
 const source=readFileSync(new URL("../cloudflare/src/worker.js",import.meta.url),"utf8");
 const constants=source.slice(source.indexOf("const TENANT_NON_CASCADE_PURGE_SQL="),source.indexOf("const TENANT_DELETION_EVIDENCE_BATCH="));
 const finalizer=source.slice(source.indexOf("async function heartbeatTenantDeletionClaim("),source.indexOf("async function processDeletionRequest("));
 let released=[],purgeCalls=0,hold=null;
 const finalize=new Function("activeLegalHold","tenantDeletionFingerprint","releaseTenantDeletionClaim","vendorRetailPurgeStatements","checkpointProductionDocumentErasure",constants+finalizer+"return finalizeTenantDeletion;")(
   async()=>hold,async()=>"synthetic-fingerprint",async(_env,_id,_token,status,error)=>{released.push([status,error]);return true},
   async()=>{purgeCalls++;throw Error("synthetic_purge_reached")},checkpointProductionDocumentErasure);
 const dr={id:"req",tenant_id:"target"};
 const DB={prepare(query){return {bind(){return this},first(){return query.includes("SELECT id FROM deletion_requests")?{id:"req"}:{c:0}}}}};
 const core={DB,APP_ENV:"production",PUBLIC_ORIGIN:"https://thebedesk.com",THEBE_AI_EXPORTS_ENABLED:"false"};
 await assert.rejects(finalize(core,dr,"claim"),/synthetic_purge_reached/);
 assert.equal(purgeCalls,1,"the disabled core-only path must still reach existing purge");
 const partial={...core,AI_EXPORT_PRODUCTION_DATABASE_ID:PRODUCTION_EXPORT_DATABASE};
 const blocked=await finalize(partial,dr,"claim");
 assert.equal(blocked.error,"ai_document_erasure_unverified");
 assert.deepEqual(released.pop(),["failed","ai_document_erasure_unverified"]);
 assert.equal(purgeCalls,1,"partial profile must fail before existing purge");
 hold={id:"hold-1"};
 assert.equal((await finalize(partial,dr,"claim")).error,"legal_hold_active");
 assert.deepEqual(released.pop(),["blocked","legal_hold:hold-1"]);
 assert.equal(purgeCalls,1);
});
