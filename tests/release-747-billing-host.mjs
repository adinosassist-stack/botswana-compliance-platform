import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {splitSqliteMigrationStatements} from '../scripts/sqlite-migration-statements.mjs';
import {command,schema,STEPS,DB_ID,handle,ORIGIN,PATH} from '../cloudflare/src/release-747-billing-host.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('exact sealed candidate: staged rehearsal sequence with unrelated fixture, scope and rollback',async t=>{
 assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:new URL('..',import.meta.url),encoding:'utf8'}).trim(),'d1cfc3dcc9b359cd89998620e508e38c61536dd0');
 const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('offline')}}",compatibilityDate:'2026-09-03',d1Databases:{DB:'release-747-billing-host-synthetic'}}));t.after(()=>mf.dispose());
 const db=await mf.getD1Database('DB');
 const migrations=splitSqliteMigrationStatements(read('cloudflare/schema.sql'));
 for(let i=0;i<migrations.length;i+=30)await db.batch(migrations.slice(i,i+30).map(q=>db.prepare(q)));
 await db.batch([
 db.prepare('CREATE TABLE billing_staging_identity(id INTEGER PRIMARY KEY,database_id TEXT,environment TEXT)'),
 db.prepare("INSERT INTO billing_staging_identity VALUES(1,?,'billing-staging')").bind(DB_ID),
 db.prepare("INSERT INTO tenants(id,name) VALUES('preexisting-synthetic','Unrelated staging fixture')"),
 db.prepare("INSERT INTO users(id,email,display_name) VALUES('preexisting-user','unrelated@example.invalid','Unrelated fixture')"),
 db.prepare("INSERT INTO memberships(tenant_id,user_id,role,status) VALUES('preexisting-synthetic','preexisting-user','owner','active')"),
 db.prepare("INSERT INTO subscriptions(tenant_id,plan,status) VALUES('preexisting-synthetic','business','expired')"),
 ]);
 const c={nonce:'123456789abcdef0123456789abcdef0',control:'a'.repeat(64),deadline:Date.now()+300000,sessionSecret:'a'.repeat(64)+'|session',auditSecret:'a'.repeat(64)+'|audit',password:'SyntheticOnly747-123456789abcdef0123456789abcdef0!'};
 await schema(db);
 const pre=await command(db,c,'inspect');
 await assert.rejects(command(db,c,'start',{},'b'.repeat(64)),/baseline_changed/);
 await command(db,c,'start',{},pre.baseline);
 await assert.rejects(command(db,c,'start',{},pre.baseline),/start_scope/);
 await assert.rejects(command(db,c,'approve'),/step_order/);
 let prepared=0;const bounded={prepare(q){prepared++;assert.ok(prepared<=50,'per-request D1 statement budget');return db.prepare(q)},batch(q){return db.batch(q)}};
 const sessions={};
 for(const step of STEPS){
  prepared=0;
  try{const r=await command(bounded,c,step,sessions,pre.baseline);if(r.actor)sessions[r.actor]=r.session;}catch(e){throw Error(step+': '+e.message,{cause:e})}
 }
 prepared=0;const receipt=await command(bounded,c,'cleanup',{},pre.baseline);
 assert.deepEqual(receipt,{cleanupApplied:true,completed:true});
 prepared=0;assert.deepEqual(await command(bounded,c,'verify',{},pre.baseline),{residual:0,unrelatedUnchanged:true,schemaRestored:true});
 await schema(db);
 assert.equal((await db.prepare("SELECT count(*) n FROM users").first()).n,1);
 assert.equal((await db.prepare("SELECT count(*) n FROM subscriptions").first()).n,1);
 assert.equal((await command(db,c,'inspect')).baseline,pre.baseline);
 // A partial failed run must not permit any retry of the claimed step, and cleanup restores the unrelated dataset.
 const c2={...c,nonce:'223456789abcdef0123456789abcdef0',control:'c'.repeat(64),sessionSecret:'c'.repeat(64)+'|session',auditSecret:'c'.repeat(64)+'|audit',password:'SyntheticOnly747-223456789abcdef0123456789abcdef0!'};
 const p2=await command(db,c2,'inspect');await command(db,c2,'start',{},p2.baseline);
 for(const step of STEPS.slice(0,5))await command(db,c2,step);
 await assert.rejects(command(db,c2,'trial',{}),/session_input/);
 await assert.rejects(command(db,c2,'trial',{}),/step_order/);
 assert.deepEqual(await command(db,c2,'cleanup',{},p2.baseline),{cleanupApplied:true,completed:false});
 assert.deepEqual(await command(db,c2,'verify',{},p2.baseline),{residual:0,unrelatedUnchanged:true,schemaRestored:true});
 // Missing Access JWT/control must deny without even reaching the DB.
 const env={APP_ENV:'staging',BILLING_REHEARSAL_ONLY:'true',BILLING_NONCE:c.nonce,BILLING_CONTROL:c.control,BILLING_DEADLINE:String(Date.now()+10000),DB:db,BILLING_ACCESS_TEAM_ORIGIN:'https://test.cloudflareaccess.com',BILLING_ACCESS_AUD:'b'.repeat(64),BILLING_SERVICE_CLIENT_ID:'fake-test-service-client'};
 assert.equal((await handle(new Request(ORIGIN+PATH,{method:'POST',headers:{origin:ORIGIN,'x-release-747-billing':'b'.repeat(64)}}),env)).status,404);
});
