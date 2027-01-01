import assert from 'node:assert/strict';
import {test} from 'node:test';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=process.env.THEBE_747_OVERLAY;
assert.ok(root,'verified disposable overlay required');
const load=p=>import(pathToFileURL(resolve(root,p)));
const {stagingReady,STAGE_ORIGIN,STAGE_PDF_PATH,STAGE_DATABASE,STAGE_BUCKET}=await load('cloudflare/src/release-747-isolated-staging-profile.js');
const {prepareIsolatedStagingDocumentAuthoring}=await load('cloudflare/src/release-747-isolated-staging-authoring.js');
const {handleGeneralAiRoute}=await load('cloudflare/src/release-747-isolated-staging-route.js');
const {handleIsolatedStagingDraftPdf}=await load('server/release-747-isolated-staging-download.js');
const {productionExportStorageReady}=await load('cloudflare/src/ai-export-production-storage-profile.js');
const {handleProductionDraftPdf}=await load('server/ai-export-production-draft-download.js');
const never=()=>{throw Error('Unexpected external operation');};
globalThis.fetch=never;
const now=Date.now();
const actor={role:'owner',tenant_id:'synthetic-tenant',user_id:'synthetic-user',email:'owner@example.invalid',csrf_token:'synthetic-csrf'};
let reads=0;
const fixture=()=>({
 APP_ENV:'staging',PUBLIC_ORIGIN:STAGE_ORIGIN,DOCK_STAGING_PROVIDER:'openai-document',
 DOCK_STAGING_ADMISSION_ENABLED:'true',DOCK_STAGING_WORKSPACE_ORIGIN:'https://dock-staging.thebedesk.com',
 DOCK_STAGING_ACCESS_TEAM_ORIGIN:'https://fixture.cloudflareaccess.com',DOCK_STAGING_ACCESS_AUD:'a'.repeat(64),
 DOCK_DOCUMENT_WINDOW_DEADLINE:String(now+120000),
 AI_EXPORT_STAGING_DATABASE_ID:STAGE_DATABASE,AI_EXPORT_STAGING_BUCKET:STAGE_BUCKET,
 THEBE_AI_COMPATIBLE_STAGING_PDF_ENABLED:'true',THEBE_GENERAL_AI_ENABLED:'true',THEBE_GENERAL_AI_DOCUMENTS_ENABLED:'true',
 THEBE_GENERAL_AI_RESEARCH_ENABLED:'false',THEBE_LIVE_VOICE_ENABLED:'false',
 THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED:'true',THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED:'true',
 THEBE_AI_BUDGET_ENFORCEMENT_ENABLED:'true',THEBE_AI_BUDGET_RESERVATION_MICRO_USD:'100000',
 THEBE_GENERAL_AI_MODEL_PROVIDER:'openai',THEBE_GENERAL_AI_MODEL:'gpt-4.1-mini-2025-04-14',OPENAI_API_KEY:'offline-not-a-real-key',
 DOCK_RESEARCH_FIXTURE_USER_ID:actor.user_id,DOCK_RESEARCH_FIXTURE_TENANT_ID:actor.tenant_id,
 DB:{prepare:never},AI_BUDGET_DB:{prepare:never},
 AI_EXPORT_DB:{prepare(sql){assert.match(sql,/SELECT tenant_id FROM ai_document_erasure_fences/);reads++;return {bind(id){assert.equal(id,actor.tenant_id);return {first:async()=>null};}};}},
 EXPORTS:Object.fromEntries(['put','get','head','delete','list'].map(k=>[k,never])),
 GENERAL_AI_RATE_LIMITER:{limit:async()=>({success:false})}
});
const request=(url,body,origin=STAGE_ORIGIN)=>new Request(url,{method:'POST',headers:{origin,'x-csrf-token':actor.csrf_token,'content-type':'application/json'},body:JSON.stringify(body)});
test('properly isolated fixture qualifies, sealed production profile remains closed',()=>{
 const env=fixture();assert.equal(stagingReady(env,now),true);assert.equal(productionExportStorageReady(env),false);
});
test('reject production, mismatched resources, missing window, broadened features or budget',()=>{
 const env=fixture();
 for(const patch of [{APP_ENV:'production'},{PUBLIC_ORIGIN:'https://thebedesk.com'},
  {AI_EXPORT_STAGING_DATABASE_ID:'d0d6f2b3-6aec-4b72-8a56-dff8de90b9b5'},{AI_EXPORT_STAGING_BUCKET:'bw-ai-exports-production'},
  {AI_EXPORT_PRODUCTION_DATABASE_ID:'anything'},{AI_EXPORT_PRODUCTION_BUCKET:'anything'},
  {EVIDENCE:{}},{AI_EXPORT_DB:env.DB},{AI_EXPORT_DB:env.AI_BUDGET_DB},
  {DOCK_DOCUMENT_WINDOW_DEADLINE:String(now)},{DOCK_DOCUMENT_WINDOW_DEADLINE:String(now+600001)},
  {DOCK_STAGING_ADMISSION_ENABLED:'false'},{DOCK_STAGING_ACCESS_AUD:''},
  {THEBE_GENERAL_AI_RESEARCH_ENABLED:'true'},{THEBE_LIVE_VOICE_ENABLED:'true'},
  {THEBE_AI_PRODUCTION_PDF_ENABLED:'true'},{THEBE_AI_PRODUCTION_RETENTION_ENABLED:'true'},
  {THEBE_AI_COMPATIBLE_STAGING_PDF_ENABLED:'false'},{THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:'true'},
  {THEBE_AI_BUDGET_ENFORCEMENT_ENABLED:'false'},{THEBE_AI_BUDGET_RESERVATION_MICRO_USD:'1'},
  {OPENAI_API_KEY:''},{DOCK_RESEARCH_FIXTURE_USER_ID:''}])assert.equal(stagingReady({...env,...patch},now),false,JSON.stringify(patch));
});
test('sealed authoring uses stage synthetic fixture and repeated authority checks',async()=>{
 const env=fixture();let current=actor;
 const options={env,auth:actor,readCurrentAuth:async()=>current,clock:()=>now,body:{documentMode:true}};
 const v=await prepareIsolatedStagingDocumentAuthoring(options);
 assert.equal(v.ok,true);assert.ok(reads>0);
 current={...actor,tenant_id:'other'};assert.equal(await v.source.isActive(),false);
 current={...actor,email:'owner@example.com'};assert.equal(await v.source.isActive(),false);
 current=actor;env.DOCK_DOCUMENT_WINDOW_DEADLINE=String(now);assert.equal(await v.source.isActive(),false);
});
test('authoring rejects cross fixture and client-provided prior document',async()=>{
 const env=fixture(),base={env,auth:actor,readCurrentAuth:async()=>actor,clock:()=>now,body:{documentMode:true}};
 assert.equal((await prepareIsolatedStagingDocumentAuthoring({...base,auth:{...actor,user_id:'another'}})).status,403);
 assert.equal((await prepareIsolatedStagingDocumentAuthoring({...base,body:{documentMode:true,previousDocument:{}}})).status,400);
});
test('isolated route rejects production, non-document mode, wrong fixture and rate denial without provider',async()=>{
 const url=STAGE_ORIGIN+'/api/ai/general',body={question:'Draft a synthetic proposal',documentMode:true};
 const run=(env,auth=actor,req=request(url,body))=>handleGeneralAiRoute({request:req,path:'/api/ai/general',env,auth,readCurrentAuth:async()=>auth});
 assert.equal((await run({...fixture(),APP_ENV:'production'})).status,404);
 assert.equal((await run(fixture(),{...actor,email:'owner@example.com'})).status,403);
 assert.equal((await run(fixture(),actor,request(url,{...body,documentMode:false}))).status,404);
 assert.equal((await run(fixture(),actor,request('https://thebedesk.com/api/ai/general',body))).status,404);
 assert.equal((await run(fixture())).status,429);
});
test('PDF only accepts stage direct route and synthetic authority; original production route remains closed',async()=>{
 const env=fixture(),body={conversationId:'00000000-0000-4000-8000-000000000001',messageId:'00000000-0000-4000-8000-000000000002'};
 const url=STAGE_ORIGIN+STAGE_PDF_PATH;
 const run=(req,auth=actor,e=env)=>handleIsolatedStagingDraftPdf({request:req,env:e,authenticate:async()=>auth,clock:()=>now,renderPdf:never});
 assert.equal((await run(request('https://thebedesk.com/api/ai/exports/pdf',body))).status,404);
 assert.equal((await run(request(url+'?q=1',body))).status,404);
 assert.equal((await run(request(url,body,'https://thebedesk.com'))).status,403);
 assert.equal((await run(request(url,body),{...actor,user_id:'other'})).status,403);
 assert.equal((await run(request(url,{}))).status,400);
 assert.equal((await run(request(url,body),actor,{...env,APP_ENV:'production'})).status,404);
 assert.equal((await handleProductionDraftPdf({request:request(url,body),env,authenticate:never,clock:()=>now,renderPdf:never})).status,404);
});
