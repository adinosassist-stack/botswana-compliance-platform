import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {prepareProductionStores,qualifySchemas,ACCOUNT,CORE,STORE,BASELINE} from '../scripts/prepare-production-stores.mjs';
const vendorPath=new URL('../db/drafts/vendor-retail-phase0.sql',import.meta.url);
const sql={vendor:readFileSync(vendorPath,'utf8'),ai:readFileSync(new URL('../docs/ai-export-production-schema-candidate.sql',import.meta.url),'utf8')};
const newId='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
function fixture(change={}){
 const core=new DatabaseSync(':memory:'),ai=new DatabaseSync(':memory:');
 core.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE memberships(tenant_id TEXT,user_id TEXT,role TEXT,status TEXT);
 CREATE TABLE operating_locations(id TEXT,tenant_id TEXT,name TEXT,active INTEGER);
 CREATE TABLE finance_customers(id TEXT,tenant_id TEXT,status TEXT);
 CREATE TABLE finance_invoices(id TEXT,tenant_id TEXT,customer_id TEXT,total_minor INTEGER,currency TEXT,status TEXT);
 INSERT INTO finance_customers VALUES('untouched','customer','active');`);
 const writes=[],receipts=[];let database=false,bucket=false,policy=null,calls=0;
 const api=async(method,path,body)=>{
   const u=new URL('https://api.example'+path),p=u.pathname,base='/accounts/'+ACCOUNT;
   assert.ok(p.startsWith(base+'/'),'account must be pinned');
   if(change.intercept){const r=await change.intercept({method,path:p,body,core,ai,writes});if(r!==undefined)return r}
   if(method==='GET'&&p.endsWith('/workers/scripts/bw-compliance-os/deployments'))return {deployments:[{versions:[{version_id:change.version??BASELINE,percentage:100}]}]};
   if(method==='GET'&&p.endsWith('/workers/scripts/bw-compliance-os/settings'))return {bindings:[{name:'DB',type:'d1',id:CORE},{name:'THEBE_AI_EXPORTS_ENABLED',type:'plain_text',text:change.enabled?'true':'false'}]};
   if(p===base+'/d1/database'&&method==='GET')return change.existing?[{name:STORE,uuid:newId}]:[];
   if(p===base+'/r2/buckets'&&method==='GET')return {buckets:[]};
   if(method==='GET'&&p.endsWith('/time_travel/bookmark'))return {bookmark:'00000001-00000001-00000001-00000001'};
   if(method==='GET'&&p===base+'/d1/database/'+CORE)return {uuid:CORE,name:'existing-core'};
   if(method==='GET'&&p===base+'/d1/database/'+newId)return {uuid:newId,name:STORE};
   if(method==='GET'&&p.endsWith('/domains/managed'))return {enabled:!!change.publicBucket};
   if(method==='GET'&&p.endsWith('/domains/custom'))return {domains:[]};
   if(method==='GET'&&p.endsWith('/lifecycle'))return change.badLifecycle?{rules:[]}:policy;
   if(method==='POST'&&p.endsWith('/query')){
     const db=p.includes('/'+CORE+'/')?core:ai;
     if(/^\s*(SELECT|PRAGMA)\b/i.test(body.sql))return [{success:true,results:db.prepare(body.sql).all(...(body.params??[]))}];
     writes.push({method,path:p,sql:body.sql});db.exec(body.sql);return [{success:true,results:[]}];
   }
   writes.push({method,path:p,body});
   if(method==='POST'&&p===base+'/d1/database'){assert.equal(body.name,STORE);database=true;return {name:STORE,uuid:change.returnedId??newId}}
   if(method==='POST'&&p===base+'/r2/buckets'){assert.equal(database,true);assert.equal(body.name,STORE);bucket=true;return {name:STORE}}
   if(method==='PUT'&&p.endsWith('/lifecycle')){assert.equal(bucket,true);policy=structuredClone(body);return {}}
   assert.fail('Unexpected API operation: '+method+' '+p);
 };
 const assertCurrent=async()=>{calls++;if(change.staleAt&&calls>=change.staleAt)throw Error('production_prepare_main_changed')};
 return {core,ai,writes,receipts,options:{api,assertCurrent,sql,report:r=>receipts.push(r)},close(){core.close();ai.close()}};
}
test('real SQLite exact schemas prepare once, preserve customer rows, remain unbound and record recovery',async()=>{
 const f=fixture();try{
  const r=await prepareProductionStores(f.options);assert.equal(r.prepared,true);assert.equal(r.activation,false);
  assert.equal(r.aiDatabase,newId);assert.equal(r.bucket,STORE);assert.ok(r.coreBookmark&&r.aiBookmark&&r.vendorBookmark);
  assert.deepEqual(f.core.prepare('SELECT * FROM finance_customers').all().map(x=>({...x})),[{id:'untouched',tenant_id:'customer',status:'active'}]);
  for(const table of ['vendor_retail_products','vendor_retail_events','vendor_retail_lines'])assert.equal(f.core.prepare('SELECT count(*) n FROM '+table).get().n,0);
  assert.equal(f.writes.length,5);
  assert.ok(!f.writes.some(x=>/workers|domains|restore/.test(x.path)));
  const expected=qualifySchemas(sql);assert.equal(JSON.parse(expected.vendor).length,8);assert.equal(JSON.parse(expected.ai).length,14);
  assert.equal(f.receipts.at(-1).prepared,true);assert.equal(f.receipts[0].steps[0],'read_only_preflight');
 }finally{f.close()}
});
for(const [name,change] of [['live version changed',{version:'other'}],['exports enabled',{enabled:true}],['exact database already exists',{existing:true}],['stale approved source',{staleAt:1}]])test(name+' denies before writes',async()=>{
 const f=fixture(change);try{await assert.rejects(prepareProductionStores(f.options),/production_prepare_/);assert.equal(f.writes.length,0)}finally{f.close()}
});
test('modified SQL, even whitespace, denies before all network access',async()=>{
 await assert.rejects(prepareProductionStores({api:async()=>assert.fail('network'),assertCurrent:async()=>assert.fail('source'),sql:{...sql,ai:sql.ai+'\n'}}),/sql_digest/);
});
test('partial Vendor schema and missing prerequisites deny before writes',async()=>{
 for(const statement of ['CREATE TABLE vendor_retail_products(tenant_id TEXT)','DROP TABLE memberships']){
  const f=fixture();try{f.core.exec(statement);await assert.rejects(prepareProductionStores(f.options),/production_prepare_/);assert.equal(f.writes.length,0)}finally{f.close()}
 }
});
test('a production/staging alias returned for the new database stops after its receipt boundary',async()=>{
 for(const returnedId of [CORE,'ee6ddc6b-9de7-43f5-97e8-39442f1d1135','f962cc50-9cdb-4a20-a6ad-1b378c39f6ad','c63255cf-c589-4f6b-99c7-2d2e437566b5','812f9021-890b-41e6-8fa1-6001f90a9b53']){
  const f=fixture({returnedId});try{await assert.rejects(prepareProductionStores(f.options),/new_database_identity/);assert.equal(f.writes.length,1);assert.ok(!f.writes.some(x=>x.sql))}finally{f.close()}
 }
});
for(const [name,change] of [['unexpected public access',{publicBucket:true}],['lifecycle readback failure',{badLifecycle:true}],['source drift after first resource',{staleAt:3}]])test(name+' leaves features off and never applies schema',async()=>{
 const f=fixture(change);try{await assert.rejects(prepareProductionStores(f.options),/production_prepare_/);assert.ok(!f.writes.some(x=>x.sql));assert.ok(!f.writes.some(x=>x.method==='DELETE'));assert.equal(f.receipts.at(-1)?.prepared,false)}finally{f.close()}
});
test('core schema race after AI preparation blocks Vendor application without dropping anything',async()=>{
 let injected=false;
 const f=fixture({intercept:({method,path,core,ai})=>{
  if(!injected&&method==='POST'&&path.includes('/'+CORE+'/query')&&ai.prepare("SELECT name FROM sqlite_master WHERE name='ai_document_drafts'").get()){
   core.exec('CREATE TABLE unexpected_parallel_change(id TEXT)');injected=true;
  }
 }});
 try{await assert.rejects(prepareProductionStores(f.options),/core_schema_changed/);assert.equal(f.writes.filter(x=>x.sql).length,1);assert.ok(!f.core.prepare("SELECT name FROM sqlite_master WHERE name='vendor_retail_events'").get());assert.equal(f.receipts.at(-1).prepared,false)}finally{f.close()}
});
test('workflow preserves existing release modes and requires independent production environment approval',()=>{
 const workflow=readFileSync(new URL('../.github/workflows/deploy-employee-reporting-release-729.yml',import.meta.url),'utf8');
 assert.ok(workflow.includes('deploy-746')&&workflow.includes('preflight-746')&&workflow.includes('verify-live-746'));
 assert.ok(workflow.includes('prepare-production-stores:'));
 assert.ok(workflow.includes('needs: prepare-stores-preflight'));
 assert.ok(workflow.includes('environment: production'));
 assert.ok(workflow.includes('prevent_self_review==true'));
 assert.ok(workflow.includes('thebe-desk-production'));
 assert.ok(workflow.includes('scripts/prepare-production-stores.mjs'));
});
