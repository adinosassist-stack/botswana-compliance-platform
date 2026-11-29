import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import pg from 'pg';
import {z} from 'zod';
import {validRegistrationLegalAcceptance,REGISTRATION_LEGAL_VERSION,registrationLegalAcceptanceValues,REGISTRATION_LEGAL_INSERT_PG} from '../shared/registration-legal-acceptance.js';

// The exact Node registration schema/handler run against a disposable real
// PostgreSQL schema. Authentication middleware/provider calls are stubbed;
// this is transactional route qualification, not a booted-server test.
test('Node registration validates and atomically retains consent on real PostgreSQL',{skip:!process.env.DATABASE_URL},async t=>{
 const connectionString=process.env.DATABASE_URL;
 const schema='consent_'+randomUUID().replaceAll('-','');
 const admin=new pg.Client({connectionString});await admin.connect();
 await admin.query('create schema '+schema);
 const pool=new pg.Pool({connectionString,options:'-c search_path='+schema+',public'});
 t.after(async()=>{await pool.end();await admin.query('drop schema '+schema+' cascade');await admin.end()});
 await pool.query(`
 create table users(id uuid primary key default gen_random_uuid(),email text unique not null,display_name text,password_salt text,password_hash text);
 create table tenants(id uuid primary key default gen_random_uuid(),name text not null);
 create table memberships(tenant_id uuid references tenants(id) on delete cascade,user_id uuid references users(id) on delete cascade,role text,primary key(tenant_id,user_id));
 create table app_state(tenant_id uuid primary key references tenants(id) on delete cascade,state jsonb);
 create table subscriptions(tenant_id uuid primary key references tenants(id) on delete cascade,status text,trial_ends_at timestamptz,plan text);
 create table external_identities(provider text,provider_user_id text,user_id uuid references users(id),email text,primary key(provider,provider_user_id));
 create table registration_audit(tenant_id uuid,event_data jsonb);
 `);
 const migration=readFileSync(new URL('../db/migrations/033_registration_legal_acceptance.sql',import.meta.url),'utf8');
 await pool.query(migration);await pool.query(migration);
 const source=readFileSync(new URL('../server/server.js',import.meta.url),'utf8');
 const schemaSource=source.slice(source.indexOf('const emailSchema='),source.indexOf('const resetCompleteSchema='));
 const route=source.slice(source.indexOf('app.post("/api/auth/register"'),source.indexOf('app.post("/api/auth/login"'));
 let handler,failAudit=false;
 runInNewContext(schemaSource+'\n'+route,{
  z,REGISTRATION_LEGAL_VERSION,registrationLegalAcceptanceValues,REGISTRATION_LEGAL_INSERT_PG,
  app:{post(_path,...functions){handler=functions.at(-1)}},preAuthOrigin(){},authLimiter(){},pool,
  consumeDurableAuthBudget:async()=>({allowed:true}),verifyTurnstileRegistration:async()=>true,
  hashPassword:async()=>({salt:'offline-salt',hash:'offline-hash'}),registrationTimingFloor:async()=>{},
  config:{TRIAL_DAYS:14},audit:async(client,event)=>{
   if(failAudit)throw Error('offline_audit_failure');
   await client.query('insert into registration_audit values($1,$2)',[event.tenantId,event.eventData]);
  }
 });
 const payload=email=>({email,password:'OfflinePassword-123!',companyName:'Consent test',legalAcceptance:{version:REGISTRATION_LEGAL_VERSION,accepted:true}});
 async function invoke(body){let status=200,response,error;const res={status(v){status=v;return this},json(v){response=JSON.parse(JSON.stringify(v));return this}};await handler({body,ip:'127.0.0.1',requestId:randomUUID()},res,e=>{error=e});return {status,response,error};}
 const count=async table=>Number((await pool.query('select count(*) as n from '+table)).rows[0].n);
 for(const v of [undefined,{accepted:false,version:REGISTRATION_LEGAL_VERSION},{accepted:true,version:'2099-01-01'}]){
  const r=await invoke({...payload('invalid@example.com'),legalAcceptance:v});assert.equal(r.status,400);assert.equal(await count('users'),0);
 }
 let oauthHandler;
 const start=source.indexOf('app.get("/api/auth/oauth/:provider/callback"');
 const end=source.indexOf('\n});',start)+5;
 assert.ok(start>=0&&end>start);
 runInNewContext(source.slice(start,end),{
  app:{get(_path,fn){oauthHandler=fn}},pool,validRegistrationLegalAcceptance,
  oauthConfig:()=>({}),oauthStateCookieName:()=> 'oauth_state',timingSafeTextEqual:(a,b)=>a===b,
  decodeState:()=>({provider:'google',iat:Date.now()}),consumeDurableAuthBudget:async()=>({allowed:true}),
  exchangeOAuthCode:async()=>({}),fetchOAuthProfile:async()=>({email:'oauth-new@example.com',emailVerified:true,providerId:'offline'}),
  clearOauthStateCookie(){},
 });
 let oauthStatus=200,oauthError;
 await oauthHandler({params:{provider:'google'},query:{state:'offline',code:'offline'},cookies:{oauth_state:'offline'}},{status(n){oauthStatus=n;return this},send(){return this}},e=>{oauthError=e});
 assert.equal(oauthError,undefined);assert.equal(oauthStatus,403);assert.equal(await count('users'),0);
 const valid=payload('valid@example.com');valid.legalAcceptance.acceptedAt='1900-01-01';valid.legalAcceptance.tenantId='forged';
 assert.equal((await invoke(valid)).status,202);
 const {rows:[evidence]}=await pool.query('select * from registration_legal_acceptances');
 assert.ok(evidence);assert.equal(evidence.terms_version,REGISTRATION_LEGAL_VERSION);assert.equal(evidence.accepted,true);assert.ok(evidence.accepted_at.getUTCFullYear()>2000);assert.notEqual(evidence.tenant_id,'forged');
 assert.equal((await invoke(valid)).status,202);assert.equal(await count('registration_legal_acceptances'),1);
 const results=await Promise.all([invoke(payload('race@example.com')),invoke(payload('race@example.com'))]);
 assert.deepEqual(results.map(x=>x.status),[202,202]);assert.ok(results.every(x=>!x.error));assert.deepEqual(results[0].response,results[1].response);assert.equal(await count('registration_legal_acceptances'),2);
 const tables=['users','tenants','memberships','subscriptions','app_state','registration_legal_acceptances','registration_audit'];
 const before=await Promise.all(tables.map(count));
 await pool.query(`alter table registration_legal_acceptances add constraint offline_reject_new check(user_id='${evidence.user_id}') not valid`);
 const failed=await invoke(payload('consent-fail@example.com'));assert.equal(failed.error?.code,'23514');assert.equal(failed.response,undefined);assert.deepEqual(await Promise.all(tables.map(count)),before);
 await pool.query('alter table registration_legal_acceptances drop constraint offline_reject_new');
 failAudit=true;const auditFailure=await invoke(payload('audit-fail@example.com'));assert.match(auditFailure.error?.message,/offline_audit_failure/);assert.deepEqual(await Promise.all(tables.map(count)),before);failAudit=false;
 await assert.rejects(pool.query("update registration_legal_acceptances set terms_version='forged'"),/immutable/);
 const {rows}=await pool.query('select * from registration_legal_acceptances');
 await assert.rejects(pool.query(REGISTRATION_LEGAL_INSERT_PG,registrationLegalAcceptanceValues(rows[0].tenant_id,rows[1].user_id)),e=>e.code==='23503');
 await pool.query('delete from users where id=$1',[evidence.user_id]);assert.equal(await count('registration_legal_acceptances'),1);
});
