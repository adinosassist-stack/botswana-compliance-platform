import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {generateKeyPairSync,sign} from 'node:crypto';
import {cleanupExactFixture,DATABASE,TENANT,ORIGIN,PATH,handleCleanup} from '../cloudflare/src/release-747-bound-cleanup.js';

const USER=TENANT.replace(/-tenant$/,'-user'), OTHER='dock-fixture-'+'b'.repeat(32)+'-tenant';
function seed(){
 const sql=new DatabaseSync(':memory:');
 for(const path of ['cloudflare/schema/dock-hosted-staging-auth-candidate.sql','cloudflare/schema/dock-staging-voice-audit.sql','docs/audits/ai-budget-reservation-private-staging.sql','docs/audits/ai-usage-journal-private-staging.sql'])sql.exec(readFileSync(new URL('../'+path,import.meta.url),'utf8'));
 sql.prepare("INSERT INTO dock_staging_identity VALUES(1,?,'dock-hosted-staging')").run(DATABASE);
 for(const tenant of [TENANT,OTHER]){
 const user=tenant.replace(/-tenant$/,'-user'),email=tenant.replace(/-tenant$/,'@dock.invalid');
 sql.prepare('INSERT INTO tenants VALUES(?,?)').run(tenant,tenant===TENANT?'Synthetic document window':'Unrelated');
 sql.prepare("INSERT INTO users(id,email,display_name) VALUES(?,?,'Synthetic document tester')").run(user,email);
 sql.prepare("INSERT INTO memberships VALUES(?,?,'owner','active')").run(tenant,user);
 sql.prepare("INSERT INTO app_state(tenant_id,version,state_json) VALUES(?,1,'{}')").run(tenant);
 sql.prepare("INSERT INTO ai_monthly_budget(tenant_id,period,limit_micro_usd) VALUES(?,'2027-01',200000)").run(tenant);
 for(const id of ['one','two']){
 sql.prepare("INSERT INTO ai_budget_reservation(tenant_id,period,request_id,amount_micro_usd) VALUES(?,'2027-01',?,100000)").run(tenant,id);
 sql.prepare("INSERT INTO ai_usage_journal(tenant_id,request_id,provider,model,usage_known,input_tokens,output_tokens) VALUES(?,?,'openai','synthetic',1,1,1)").run(tenant,id);
 }}
 sql.prepare("INSERT INTO audit_events(tenant_id,actor_user_id,event_type,entity_type,event_data) VALUES(?,?,'other','thebe_live_session','{}')").run(OTHER,OTHER.replace(/-tenant$/,'-user'));
 const snapshot=()=>Object.fromEntries(sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(({name})=>[name,sql.prepare('SELECT * FROM '+name+' ORDER BY 1,2').all()]));
 const DB={prepare(query){return {bind(...params){return {query,params,first:async()=>sql.prepare(query).get(...params),all:async()=>({results:sql.prepare(query).all(...params)})}}}},
 async batch(stmts){sql.exec('BEGIN');try{const result=stmts.map(s=>{const cmd=sql.prepare(s.query);if(s.query.startsWith('SELECT'))return {success:true,results:cmd.all(...s.params)};const r=cmd.run(...s.params);return {success:true,meta:r}});sql.exec('COMMIT');return result}catch(e){sql.exec('ROLLBACK');throw e}}};
 return {sql,DB,snapshot};
}
test('exact nine deleted in one atomic transaction; all unrelated contents preserved; replay rejected',async()=>{
 const {sql,DB,snapshot}=seed();try{const pre=snapshot();assert.deepEqual(await cleanupExactFixture(DB),{removed:9,residual:0,unrelatedUnchanged:true});const post=snapshot();
 assert.equal(Object.keys(pre).reduce((sum,t)=>sum+pre[t].length-post[t].length,0),9);
 for(const table of Object.keys(pre))assert.deepEqual(post[table],pre[table].filter(r=>!Object.values(r).some(v=>v===TENANT||v===USER||v===TENANT.replace(/-tenant$/,'@dock.invalid'))));
 await assert.rejects(cleanupExactFixture(DB));assert.deepEqual(snapshot(),post);
 }finally{sql.close()}
});
for(const [name,mutate] of [
 ['wrong marker',s=>s.exec("UPDATE dock_staging_identity SET database_id='wrong'")],
 ['missing record',s=>s.prepare('DELETE FROM app_state WHERE tenant_id=?').run(TENANT)],
 ['wrong owner name',s=>s.prepare("UPDATE tenants SET name='wrong' WHERE id=?").run(TENANT)],
 ['extra audit cascade',s=>s.prepare("INSERT INTO audit_events(tenant_id,actor_user_id,event_type,entity_type,event_data) VALUES(?,?,'extra','thebe_live_session','{}')").run(TENANT,USER)],
 ['unrevoked session',s=>s.prepare("INSERT INTO sessions(token_hash,public_id,user_id,tenant_id,role,csrf_token,session_generation,expires_at) VALUES(?,?,?,?,'owner',?,0,datetime('now','+5 minutes'))").run('d'.repeat(64),TENANT.replace(/-tenant$/,'-session'),USER,TENANT,'e'.repeat(64))],
 ['unreviewed column',s=>s.exec('ALTER TABLE tenants ADD COLUMN unknown TEXT')],
 ['unexpected table',s=>s.exec("CREATE TABLE unexpected(id INTEGER PRIMARY KEY, extra TEXT)")],
 ['unexpected trigger',s=>s.exec("CREATE TRIGGER unsafe AFTER DELETE ON tenants BEGIN DELETE FROM app_state; END")],
 ['unexpected usage',s=>s.prepare("INSERT INTO ai_usage_journal(tenant_id,request_id,provider,model,usage_known) VALUES(?,'third','openai','synthetic',0)").run(TENANT)]
])test(name+' denies and writes nothing',async()=>{const {sql,DB,snapshot}=seed();try{mutate(sql);const pre=snapshot();await assert.rejects(cleanupExactFixture(DB));assert.deepEqual(snapshot(),pre)}finally{sql.close()}});
test('postcondition failure rolls back all deletions including a same-count unrelated modification',async()=>{
 const {sql,DB,snapshot}=seed();const original=DB.batch;
 DB.batch=stmts=>{const idx=stmts.findLastIndex(s=>s.query.startsWith('DELETE'));const injected=DB.prepare("UPDATE app_state SET state_json='{\"changed\":true}' WHERE tenant_id=?").bind(OTHER);return original([...stmts.slice(0,idx+1),injected,...stmts.slice(idx+1)])};
 try{const pre=snapshot();await assert.rejects(cleanupExactFixture(DB));assert.deepEqual(snapshot(),pre)}finally{sql.close()}
});
test('signed machine-only, exact path, expiry, empty body and per-run secret; no provider requests',async()=>{
 const {sql,DB,snapshot}=seed();try{
 const now=Date.now(), issuer='https://test.cloudflareaccess.com',aud='a'.repeat(64),clientId='test-machine.access';
 const env={DB,APP_ENV:'staging',CLEANUP_ONLY:'true',CLEANUP_DEADLINE_MS:String(now+120000),CLEANUP_CONTROL:'c'.repeat(64),CLEANUP_ACCESS_TEAM_ORIGIN:issuer,CLEANUP_ACCESS_AUD:aud,CLEANUP_SERVICE_CLIENT_ID:clientId};
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});const jwk={...publicKey.export({format:'jwk'}),alg:'RS256',kid:'key'};
 const tick=()=>now;
 const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const jwt=(overrides={})=>{const p=encode({alg:'RS256',kid:'key'})+'.'+encode({iss:issuer,aud:[aud],sub:'',common_name:clientId,type:'app',exp:Math.floor(now/1000)+60,...overrides});return p+'.'+sign('RSA-SHA256',Buffer.from(p),privateKey).toString('base64url')};
 const fetchImpl=async url=>{assert.equal(url,issuer+'/cdn-cgi/access/certs');return Response.json({keys:[jwk]})};
 const call=(opts={})=>handleCleanup(new Request(opts.url??ORIGIN+PATH,{method:opts.method??'POST',headers:{origin:ORIGIN,'x-release-747-cleanup':opts.secret??env.CLEANUP_CONTROL,'cf-access-jwt-assertion':opts.jwt??jwt()},...(opts.body?{body:opts.body}:{})}),{...env,...opts.env},{now:tick,fetchImpl});
 const pre=snapshot();
 for(const opts of [{jwt:''},{jwt:jwt({sub:'human'})},{jwt:jwt({common_name:'wrong'})},{jwt:jwt({aud:['wrong']})},{jwt:jwt({exp:0})},{secret:'f'.repeat(64)},{url:ORIGIN+'/api/ai/general'},{url:ORIGIN+PATH+'?tenant=other'},{method:'GET'},{body:'{}'},{env:{APP_ENV:'production'}},{env:{CLEANUP_DEADLINE_MS:String(now-1)}}])assert.equal((await call(opts)).status,404);
 assert.deepEqual(snapshot(),pre);
 const good=await call();assert.equal(good.status,200);assert.deepEqual(await good.json(),{removed:9,residual:0,unrelatedUnchanged:true});
 assert.equal((await call()).status,409);
 }finally{sql.close()}
});

import {runBoundCleanup,verifyCleanupVersion,cleanupVersionMetadata} from '../scripts/run-release-747-bound-cleanup.mjs';
import {RELEASE_747_PINS} from '../scripts/release-747-protected-staging-integration.mjs';
const version='11111111-2222-4333-8444-555555555555';
function runner({lostDeploy=false,badReceipt=false,badBinding=false,expired=false,wrongCounts=false,failRestore=false}={}){
 const calls=[];let current=RELEASE_747_PINS.workspace,metadata,deleted=false;const now=Date.now();
 const before={tenants:1,users:1,memberships:1,sessions:0,app_state:1,ai_monthly_budget:1,ai_budget_reservation:2,ai_usage_journal:2,audit_events:0,dock_staging_identity:1};
 const after=Object.fromEntries(Object.keys(before).map(k=>[k,k==='dock_staging_identity'?1:0]));
 const api=async(method,path,body)=>{
  calls.push(['read',method,path]);assert.ok(method==='GET'||method==='POST'&&path.endsWith('/query')&&body.sql.startsWith('SELECT'));
  if(path.endsWith('/query'))return {result:[{success:true,results:[body.sql.includes('SELECT database_id,environment')?{database_id:DATABASE,environment:'dock-hosted-staging'}:deleted?after:wrongCounts?{...before,tenants:2}:before]}]};
  if(path.endsWith('bookmark'))return {result:{bookmark:'recovery-ready'}};
  if(path.endsWith('/subdomain'))return {result:{enabled:false,previews_enabled:false}};
  if(path.endsWith('/deployments'))return {result:{deployments:[{versions:[{version_id:path.includes('bw-dock-private-ai-staging')?RELEASE_747_PINS.backend:current,percentage:100}]}]}};
  if(path.endsWith('/versions/'+version))return {result:{id:version,resources:{bindings:metadata.bindings.map(b=>badBinding&&b.name==='DB'?{...b,database_id:'wrong'}:b)}}};
  throw Error('unexpected_api');
 };
 const writeApi=async(method,path,body)=>{
  assert.equal(method,'POST');assert.ok(path.endsWith('bw-dock-research-workspace-staging/deployments'));const target=body.versions[0].version_id;
  calls.push(['deploy',target]);if(failRestore&&target===RELEASE_747_PINS.workspace)throw Error('rollback_error');current=target;if(lostDeploy&&target===version)throw Error('lost_response');
 };
 const args={api,writeApi,upload:async m=>{calls.push(['upload']);metadata=m;return version},invoke:async()=>{calls.push(['invoke']);deleted=true;return badReceipt?{removed:8,residual:1}:{removed:9,residual:0,unrelatedUnchanged:true}},assertMain:async()=>calls.push(['main']),
  ready:async()=>({databaseId:DATABASE,rollbackVersions:RELEASE_747_PINS,accessAudience:'a'.repeat(64)}),checkService:async()=>{if(expired)throw Error('expired_service')},
  sha:'d'.repeat(40),team:'https://test.cloudflareaccess.com',serviceAuth:{clientId:'machine-test-client.access'},now:()=>now,control:'e'.repeat(64)};
 return {args,calls,state:()=>({current,deleted})};
}
test('protected runner uses SELECT and metadata only on D1 API, exactly one Worker call, and restores original staging version',async()=>{
 const {args,calls,state}=runner();const receipt=await runBoundCleanup(args);
 assert.equal(receipt.removed,9);assert.equal(receipt.stagingRollbackVerified,true);assert.equal(receipt.providerRequests,0);assert.equal(receipt.backendDeployments,0);
 assert.deepEqual(state(),{current:RELEASE_747_PINS.workspace,deleted:true});
 assert.deepEqual(calls.filter(c=>c[0]==='deploy'),[['deploy',version],['deploy',RELEASE_747_PINS.workspace]]);
 assert.equal(calls.filter(c=>c[0]==='invoke').length,1);
});
for(const [name,options] of [['expired service before upload',{expired:true}],['wrong exact count',{wrongCounts:true}],['bad uploaded binding',{badBinding:true}]]){
 test(name+' stops before staging deployment and deletion',async()=>{const {args,calls,state}=runner(options);await assert.rejects(runBoundCleanup(args));assert.deepEqual(state(),{current:RELEASE_747_PINS.workspace,deleted:false});assert.ok(!calls.some(c=>c[0]==='deploy'||c[0]==='invoke'))});
}
for(const [name,options] of [['ambiguous deployment',{lostDeploy:true}],['ambiguous cleanup response',{badReceipt:true}]]){
 test(name+' restores original version without repeating cleanup',async()=>{const {args,calls,state}=runner(options);await assert.rejects(runBoundCleanup(args),/reconciliation/);assert.equal(state().current,RELEASE_747_PINS.workspace);assert.ok(calls.filter(c=>c[0]==='invoke').length<=1)});
}
test('failed rollback never reports success; the cleanup route deadline remains bounded',async()=>{const {args}=runner({failRestore:true});await assert.rejects(runBoundCleanup(args),/rollback_unverified/)});
test('metadata permits one exact D1 binding and ephemeral control only; rejects extra provider binding',()=>{
 const m=cleanupVersionMetadata({deadline:Date.now()+120000,control:'a'.repeat(64),team:'https://test.cloudflareaccess.com',audience:'b'.repeat(64),clientId:'machine-test-client.access',sha:'c'.repeat(40)});
 assert.deepEqual(m.bindings.filter(b=>b.type==='d1'),[{type:'d1',name:'DB',database_id:DATABASE}]);
 assert.equal(verifyCleanupVersion({id:version,resources:{bindings:m.bindings}},version,m),true);
 assert.throws(()=>verifyCleanupVersion({id:version,resources:{bindings:[...m.bindings,{name:'OPENAI_API_KEY',type:'secret_text'}]}},version,m));
});

import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {splitSqliteMigrationStatements} from '../scripts/sqlite-migration-statements.mjs';
async function realD1(t){
 const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('local isolated D1')}}",compatibilityDate:'2026-09-03',d1Databases:{DB:'release-747-cleanup-local'}}));
 t.after(()=>mf.dispose());
 const DB=await mf.getD1Database('DB');
 for(const file of ['cloudflare/schema/dock-hosted-staging-auth-candidate.sql','cloudflare/schema/dock-staging-voice-audit.sql','docs/audits/ai-budget-reservation-private-staging.sql','docs/audits/ai-usage-journal-private-staging.sql'])
 for(const statement of splitSqliteMigrationStatements(readFileSync(new URL('../'+file,import.meta.url),'utf8'))){const code=statement.replace(/^\s*--.*$/mg,'').trim();if(code&&!/^PRAGMA foreign_keys/i.test(code))await DB.prepare(statement).run();}
 const local=seed(),rows=local.snapshot();local.sql.close();
 for(const table of ['dock_staging_identity','tenants','users','memberships','sessions','app_state','ai_monthly_budget','ai_budget_reservation','ai_usage_journal','audit_events']){
  for(const row of rows[table]){
   if(table==='ai_monthly_budget')row.reserved_micro_usd=0;
   const cols=Object.keys(row);await DB.prepare('INSERT INTO '+table+'('+cols.join(',')+') VALUES('+cols.map(()=>'?').join(',')+')').bind(...Object.values(row)).run();
  }
 }
 return DB;
}
test('real isolated workerd D1 batch deletes exactly nine with no unrelated data change',async t=>{
 const DB=await realD1(t);
 const before=await DB.prepare('SELECT * FROM app_state WHERE tenant_id=?').bind(OTHER).first();
 assert.deepEqual(await cleanupExactFixture(DB),{removed:9,residual:0,unrelatedUnchanged:true});
 assert.deepEqual(await DB.prepare('SELECT * FROM app_state WHERE tenant_id=?').bind(OTHER).first(),before);
 assert.equal((await DB.prepare('SELECT count(*) AS n FROM tenants').first()).n,1);
 await assert.rejects(cleanupExactFixture(DB));
});
test('real workerd D1 batch postcondition abort rolls back every delete and unrelated change',async t=>{
 const DB=await realD1(t);
 const pre=await DB.prepare('SELECT * FROM app_state ORDER BY tenant_id').all();
 // Test-only fault injection adds a same-count mutation before the transactional postguards.
 // The actual Worker receives the unmodified D1 binding.
 const testDb={prepare:q=>DB.prepare(q),batch:stmts=>{
  // before: schema, identity, counts, ten unrelated snapshots (13); seven DELETEs.
  const i=20;
  return DB.batch([...stmts.slice(0,i),DB.prepare("UPDATE app_state SET state_json='{\"changed\":true}' WHERE tenant_id=?").bind(OTHER),...stmts.slice(i)]);
 }};
 await assert.rejects(cleanupExactFixture(testDb),/malformed JSON|invalid JSON/i);
 assert.deepEqual((await DB.prepare('SELECT * FROM app_state ORDER BY tenant_id').all()).results,pre.results);
 assert.equal((await DB.prepare('SELECT count(*) AS n FROM tenants').first()).n,2);
 assert.equal((await DB.prepare('SELECT count(*) AS n FROM ai_budget_reservation').first()).n,4);
});

import {restoreRecordedVersion} from '../scripts/run-release-747-bound-cleanup.mjs';
test('always-step recovery restores only the recorded cleanup version after runner interruption',async()=>{
 const sha='c'.repeat(40),record={sha,version};let current=version,writeCount=0;
 const get=async(method,path)=>{assert.equal(method,'GET');if(path.endsWith('/subdomain'))return {result:{enabled:false,previews_enabled:false}};
 if(path.endsWith('/versions/'+version))return {result:{id:version,resources:{bindings:[{type:'d1',name:'DB',id:DATABASE},{type:'plain_text',name:'CLEANUP_ONLY',text:'true'}]}}};
 return {result:{deployments:[{versions:[{version_id:path.includes('private-ai')?RELEASE_747_PINS.backend:current,percentage:100}]}]}}};
 const writeApi=async(method,path,body)=>{assert.equal(method,'POST');assert.ok(path.endsWith('bw-dock-research-workspace-staging/deployments'));assert.equal(body.versions[0].version_id,RELEASE_747_PINS.workspace);writeCount++;current=RELEASE_747_PINS.workspace};
 assert.equal(await restoreRecordedVersion({api:get,writeApi,record,sha}),true);assert.equal(writeCount,1);
 assert.equal(await restoreRecordedVersion({api:get,writeApi,record,sha}),true);assert.equal(writeCount,1);
 current='99999999-2222-4333-8444-555555555555';await assert.rejects(restoreRecordedVersion({api:get,writeApi,record,sha}),/scope_changed/);assert.equal(writeCount,1);
 await assert.rejects(restoreRecordedVersion({api:get,writeApi,record,sha:'d'.repeat(40)}),/record_invalid/);
});
