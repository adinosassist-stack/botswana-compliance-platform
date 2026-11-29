import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {splitSqliteMigrationStatements} from '../scripts/sqlite-migration-statements.mjs';
import worker from '../cloudflare/src/worker.js';
import {validRegistrationLegalAcceptance,REGISTRATION_LEGAL_VERSION,REGISTRATION_LEGAL_CONTENT,REGISTRATION_LEGAL_INSERT_D1,registrationLegalAcceptanceValues} from '../shared/registration-legal-acceptance.js';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const legalAcceptance={version:REGISTRATION_LEGAL_VERSION,accepted:true};
let mf,DB,seq=0;
test.before(async()=>{
 mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('isolated')}}",compatibilityDate:'2026-09-03',d1Databases:{DB:'registration-consent-offline'}}));
 DB=await mf.getD1Database('DB');
 const statements=splitSqliteMigrationStatements(read('cloudflare/schema.sql')+'\n'+read('cloudflare/migrations/20261129_registration_legal_acceptance.sql')); 
 for(let i=0;i<statements.length;i+=30)await DB.batch(statements.slice(i,i+30).map(s=>DB.prepare(s)));
});
test.after(async()=>mf?.dispose());
const env=()=>({DB,APP_ENV:'staging',SESSION_SECRET:'s'.repeat(48),PUBLIC_ORIGIN:'https://app.example'});
const input=email=>({email,password:'StrongOfflinePassword-123!',companyName:'Offline consent test',legalAcceptance});
const post=body=>worker.fetch(new Request('https://app.example/api/auth/register',{method:'POST',headers:{origin:'https://app.example','content-type':'application/json','cf-connecting-ip':'198.51.100.'+(++seq)},body:JSON.stringify(body)}),env(),{waitUntil(){}});
const count=async table=>(await DB.prepare('SELECT count(*) AS n FROM '+table).first()).n;
test('only exact affirmative acceptance is valid; notice hashes and browser versions match current publication',()=>{
 assert.equal(validRegistrationLegalAcceptance(legalAcceptance),true);
 for(const v of [null,[],{},true,{accepted:'true',version:REGISTRATION_LEGAL_VERSION},{accepted:false,version:REGISTRATION_LEGAL_VERSION},{accepted:true,version:'2099-01-01'},{accepted:true,version:'2026-10-13'}])assert.equal(validRegistrationLegalAcceptance(v),false);
 for(const [path,key] of [['public/terms/index.html','termsSha256'],['public/privacy/index.html','privacySha256']])assert.equal(createHash('sha256').update(read(path)).digest('hex'),REGISTRATION_LEGAL_CONTENT[key]);
 for(const path of ['public/js/auth-portal.js','public/js/register-direct.js','public/register-direct.html'])assert.ok(read(path).includes(REGISTRATION_LEGAL_VERSION));
});
test('actual Worker rejects absent, false and stale acceptance before account creation',async()=>{
 const before=await count('users');
 for(const value of [undefined,{...legalAcceptance,accepted:false},{...legalAcceptance,version:'2099-01-01'}]){
  const response=await post({...input('invalid-'+seq+'@example.com'),legalAcceptance:value});
  assert.equal(response.status,400);assert.equal((await response.json()).error,'legal_acceptance_required');
 }
 assert.equal(await count('users'),before);assert.equal(await count('registration_legal_acceptances'),0);
});
test('actual Worker creates durable server-derived acceptance with account, preserves replay and ignores spoofed evidence',async()=>{
 const email='valid@example.com';const payload=input(email);payload.legalAcceptance={...legalAcceptance,tenantId:'forged',userId:'forged',acceptedAt:'1900-01-01',termsSha256:'forged'};
 const response=await post(payload);assert.equal(response.status,202);assert.equal(response.headers.get('set-cookie'),null);
 const original=await response.json();
 const row=await DB.prepare('SELECT a.*,u.email FROM registration_legal_acceptances a JOIN users u ON u.id=a.user_id WHERE u.email=?').bind(email).first();
 assert.ok(row);assert.notEqual(row.tenant_id,'forged');assert.notEqual(row.user_id,'forged');assert.equal(row.accepted,1);
 assert.equal(row.terms_version,REGISTRATION_LEGAL_VERSION);assert.equal(row.privacy_version,REGISTRATION_LEGAL_VERSION);
 assert.equal(row.terms_sha256,REGISTRATION_LEGAL_CONTENT.termsSha256);assert.equal(row.privacy_sha256,REGISTRATION_LEGAL_CONTENT.privacySha256);assert.ok(row.accepted_at);assert.ok(!row.accepted_at.startsWith('1900'));
 const replay=await post(input(email));assert.equal(replay.status,202);assert.deepEqual(await replay.json(),original);
 assert.equal(await count('registration_legal_acceptances'),1);
 await assert.rejects(DB.prepare("UPDATE registration_legal_acceptances SET terms_version='forged' WHERE user_id=?").bind(row.user_id).run(),/immutable/);
});
test('failed consent insert rolls back all newly created account records and never returns generic success',async()=>{
 const tables=['users','tenants','memberships','subscriptions','registration_legal_acceptances'];const before=await Promise.all(tables.map(count));
 await DB.prepare("CREATE TRIGGER reject_offline_consent BEFORE INSERT ON registration_legal_acceptances BEGIN SELECT RAISE(ABORT,'offline_consent_failure'); END").run();
 try{const response=await post(input('rollback@example.com'));assert.equal(response.status,500);assert.deepEqual(await Promise.all(tables.map(count)),before);}
 finally{await DB.prepare('DROP TRIGGER reject_offline_consent').run();}
});
test('concurrent registration creates one account and one acceptance with identical generic outcomes',async()=>{
 const email='race@example.com';const responses=await Promise.all([post(input(email)),post(input(email))]);
 assert.deepEqual(responses.map(x=>x.status),[202,202]);assert.deepEqual(await responses[0].json(),await responses[1].json());
 assert.equal((await DB.prepare('SELECT count(*) AS n FROM users WHERE email=?').bind(email).first()).n,1);
 assert.equal((await DB.prepare('SELECT count(*) AS n FROM registration_legal_acceptances a JOIN users u ON u.id=a.user_id WHERE u.email=?').bind(email).first()).n,1);
});
test('membership-bound evidence denies cross-tenant identity and account deletion removes its consent record',async()=>{
 const rows=(await DB.prepare('SELECT * FROM registration_legal_acceptances ORDER BY user_id').all()).results;assert.equal(rows.length,2);
 await assert.rejects(DB.prepare(REGISTRATION_LEGAL_INSERT_D1).bind(...registrationLegalAcceptanceValues(rows[0].tenant_id,rows[1].user_id)).run(),/FOREIGN KEY/);
 await DB.prepare('DELETE FROM users WHERE id=?').bind(rows[0].user_id).run();
 assert.equal((await DB.prepare('SELECT count(*) AS n FROM registration_legal_acceptances WHERE user_id=?').bind(rows[0].user_id).first()).n,0);
});

test('OAuth sign-in without explicit registration consent cannot silently create a new account',async()=>{
 const oauthEnv={...env(),PUBLIC_APP_URL:'https://app.example',AUDIT_INTEGRITY_SECRET:'a'.repeat(48),GOOGLE_OAUTH_CLIENT_ID:'offline-client',GOOGLE_OAUTH_CLIENT_SECRET:'offline-secret',GOOGLE_OAUTH_REDIRECT_URI:'https://app.example/api/auth/oauth/google/callback'};
 const start=await worker.fetch(new Request('https://app.example/api/auth/oauth/google/start'),oauthEnv,{waitUntil(){}});
 assert.equal(start.status,302,await start.clone().text());
 const state=new URL(start.headers.get('location')).searchParams.get('state');assert.ok(state);
 const cookie=start.headers.get('set-cookie').split(';')[0];
 const before=await count('users');const realFetch=globalThis.fetch;let providerCalls=0,profileEmail='new-social@example.com';
 globalThis.fetch=async url=>{
  providerCalls++;
  if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'offline-token'});
  if(url==='https://openidconnect.googleapis.com/v1/userinfo')return Response.json({sub:'offline-social-new',email:profileEmail,email_verified:true,name:'Offline'});
  throw Error('unexpected_offline_provider_call');
 };
 try{
  const response=await worker.fetch(new Request('https://app.example/api/auth/oauth/google/callback?code=offline&state='+encodeURIComponent(state),{headers:{cookie}}),oauthEnv,{waitUntil(){}});
  assert.equal(response.status,403);assert.equal((await response.json()).error,'legal_acceptance_required');
  assert.equal(providerCalls,2);assert.equal(await count('users'),before);
  const userId=crypto.randomUUID(),tenantId=crypto.randomUUID();profileEmail='legacy-social@example.com';
  await DB.batch([
   DB.prepare('INSERT INTO tenants(id,name) VALUES(?,?)').bind(tenantId,'Legacy offline'),
   DB.prepare('INSERT INTO users(id,email) VALUES(?,?)').bind(userId,profileEmail),
   DB.prepare("INSERT INTO memberships(tenant_id,user_id,role,status) VALUES(?,?,'owner','active')").bind(tenantId,userId)
  ]);
  const existing=await worker.fetch(new Request('https://app.example/api/auth/oauth/google/callback?code=offline&state='+encodeURIComponent(state),{headers:{cookie}}),oauthEnv,{waitUntil(){}});
  assert.equal(existing.status,302,await existing.clone().text());assert.match(existing.headers.get('set-cookie'),/__Host-bw_session=/);
  assert.equal((await DB.prepare('SELECT count(*) AS n FROM registration_legal_acceptances WHERE user_id=?').bind(userId).first()).n,0,'existing login must not invent consent');
 }finally{globalThis.fetch=realFetch;}
});
