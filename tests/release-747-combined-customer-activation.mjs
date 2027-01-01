// Offline acceptance only: exact sealed 747 Worker, real ephemeral workerd D1,
// synthetic bank settings and no provider credentials. Never a hosted runner.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {splitSqliteMigrationStatements} from '../scripts/sqlite-migration-statements.mjs';
import worker from '../cloudflare/src/worker.js';
import {REGISTRATION_LEGAL_VERSION} from '../shared/registration-legal-acceptance.js';

const CANDIDATE='d1cfc3dcc9b359cd89998620e508e38c61536dd0';
const SOURCE='9bf87cbb89d86669ea7d3f636708022096cbba26';
const ORIGIN='https://release-747-activation.example.invalid';
const adminEmail='activation-admin@example.invalid',customerEmail='activation-customer@example.invalid',otherEmail='activation-other@example.invalid';
const pass='SyntheticOnlyPassword-747!';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const consent={version:REGISTRATION_LEGAL_VERSION,accepted:true};

test('exact sealed 747 — combined registration, trial, manual payment approval, expiry, renewal and isolation',async t=>{
 const head=execFileSync('git',['rev-parse','HEAD'],{cwd:new URL('..',import.meta.url),encoding:'utf8'}).trim();
 const manifest=JSON.parse(read('release/production.json'));
 assert.equal(head,CANDIDATE,'run only in an exact immutable candidate checkout');
 assert.equal(manifest.sequence,747);assert.equal(manifest.sourceSha,SOURCE);
 // A fresh local database, never Cloudflare account bindings or networked D1.
 const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('offline')}}",compatibilityDate:'2026-09-03',d1Databases:{DB:'release-747-combined-customer-activation-offline'}}));
 t.after(()=>mf.dispose());
 const DB=await mf.getD1Database('DB');
 const migrations=splitSqliteMigrationStatements(read('cloudflare/schema.sql')+'\n'+read('cloudflare/migrations/20261129_registration_legal_acceptance.sql'));
 for(let i=0;i<migrations.length;i+=30)await DB.batch(migrations.slice(i,i+30).map(s=>DB.prepare(s)));
 const env={DB,APP_ENV:'staging',PUBLIC_ORIGIN:ORIGIN,PUBLIC_APP_URL:ORIGIN,REGISTRATION_MODE:'open',DEPLOYMENT_PROFILE:'offline-customer-activation',
  SESSION_SECRET:'offline-session-'.repeat(4),AUDIT_INTEGRITY_SECRET:'offline-audit-'.repeat(4),PLATFORM_ADMIN_EMAILS:adminEmail,
  PAYMENT_PROVIDER:'none',THEBE_BANK_NAME:'SYNTHETIC TEST BANK — NO FUNDS',THEBE_BANK_ACCOUNT_NUMBER:'00000000000',
  THEBE_BANK_BRANCH_NAME:'OFFLINE ONLY',THEBE_BANK_BRANCH_CODE:'000000',THEBE_BANK_SWIFT_CODE:'TESTBWXX',
  THEBE_AI_EXPORTS_ENABLED:'false',THEBE_GENERAL_AI_ENABLED:'false',THEBE_GENERAL_AI_RESEARCH_ENABLED:'false',THEBE_LIVE_VOICE_ENABLED:'false',
  EVIDENCE_UPLOADS_ENABLED:'true',POP_UPLOAD_STAGING_ENABLED:'false',AI_FEATURES_DEFAULT:'off'};
 const external=[];const realFetch=globalThis.fetch;
 globalThis.fetch=async(input,init)=>{
  const u=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
  if(!['127.0.0.1','localhost','[::1]'].includes(u.hostname)){
   external.push(u.hostname);throw Error('external_network_forbidden');
  }
  return realFetch(input,init);
 };
 t.after(()=>{globalThis.fetch=realFetch});
 let seq=0;
 const first=(sql,...args)=>DB.prepare(sql).bind(...args).first();
 const run=(sql,...args)=>DB.prepare(sql).bind(...args).run();
 const count=async(table,where='1=1',...args)=>(await first('SELECT count(*) AS n FROM '+table+' WHERE '+where,...args)).n;
 async function call(path,{method='GET',body,session,key,headers={}}={}){
  const req=new Request(ORIGIN+path,{method,headers:{origin:ORIGIN,'cf-connecting-ip':'198.51.100.'+(++seq%200+1),...(body!==undefined?{'content-type':'application/json'}:{}),...(session?{cookie:session.cookie,'x-csrf-token':session.csrf}:{}),...(key?{'idempotency-key':key}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})});
  const res=await worker.fetch(req,env,{waitUntil(){}});let data={};try{data=await res.clone().json()}catch{}
  return {status:res.status,data,cookie:res.headers.get('set-cookie')};
 }
 async function register(email,name,plan,acceptance=consent){
  return call('/api/auth/register',{method:'POST',body:{email,password:pass,companyName:name,plan,legalAcceptance:acceptance}});
 }
 async function login(email){const result=await call('/api/auth/login',{method:'POST',body:{email,password:pass}});
  assert.equal(result.status,200,JSON.stringify({step:'login',status:result.status,error:result.data.error}));
  assert.ok(result.data.csrfToken&&result.cookie);return {cookie:result.cookie.split(';')[0],csrf:result.data.csrfToken,tenant:result.data.user.tenantId,user:result.data.user.id};
 }
 async function billing(session,status,current,plan){const got=await call('/api/billing/status',{session});
  assert.equal(got.status,200);assert.equal(got.data.status,status);assert.equal(got.data.periodCurrent,current);assert.equal(got.data.plan,plan);return got.data;
 }
 async function entitlement(session,enabled){const e=await call('/api/entitlements',{session});assert.equal(e.status,200);
  assert.equal(e.data.periodCurrent,enabled);assert.equal(e.data.entitlements.find(x=>x.feature_key==='core_compliance')?.enabled,enabled?1:0);
  // Empty request cannot upload a file. It reaches normal validation only if
  // the real Worker entitlement guard allows this authenticated owner.
  const gate=await call('/api/evidence/integrity-upload',{method:'POST',session});
  assert.equal(gate.status,enabled?400:402,JSON.stringify({step:'feature-gate',status:gate.status,error:gate.data.error}));
  assert.equal(gate.data.error,enabled?'empty_upload':'feature_not_in_plan');
 }
 async function checkout(session,key){const r=await call('/api/payments/subscription-checkout',{method:'POST',session,key,body:{plan:'business',billingCycle:'monthly'}});
  assert.ok([200,201].includes(r.status),JSON.stringify({step:'checkout',status:r.status,error:r.data.error}));
  assert.equal(r.data.paymentOrder.amountBwp,349);assert.equal(r.data.bankTransfer.bankName,env.THEBE_BANK_NAME);assert.equal(r.data.bankTransfer.accountNumber,env.THEBE_BANK_ACCOUNT_NUMBER);return r.data.paymentOrder;
 }
 async function submit(session,order,ref,key){return call('/api/payments/manual-bank/submit',{method:'POST',session,key,body:{paymentOrderId:order.id,bankReference:ref}})}
 const approval=(session,sid,tx,flags={})=>call('/api/platform/billing/manual-payments/'+sid+'/approve',{method:'POST',session,body:{bankFundsConfirmed:true,bankAmountMatched:true,bankTransactionMatched:true,bankTransactionId:tx,...flags}});
 // Registration, immutable consent, single-account retry and 14-day trial.
 const rejected=await register(customerEmail,'Synthetic customer','starter',{accepted:false,version:REGISTRATION_LEGAL_VERSION});assert.equal(rejected.status,400);assert.equal(await count('users'),0);
 for(const [email,name] of [[customerEmail,'Synthetic Customer 747'],[otherEmail,'Synthetic Unrelated 747'],[adminEmail,'Synthetic Platform Reviewer 747']])assert.equal((await register(email,name,'starter')).status,202);
 assert.equal((await register(customerEmail,'Synthetic Customer 747','starter')).status,202);
 assert.equal(await count('users'),3);assert.equal(await count('registration_legal_acceptances'),3);
 const customer=await login(customerEmail),other=await login(otherEmail),admin=await login(adminEmail);
 assert.equal(new Set([customer.tenant,other.tenant,admin.tenant]).size,3);
 const trial=await billing(customer,'trialing',true,'starter');
 assert.ok((await first("SELECT abs((julianday(trial_ends_at)-julianday('now'))-14)<0.001 AS exact FROM subscriptions WHERE tenant_id=?",customer.tenant)).exact===1);
 assert.ok(trial.trial_ends_at);await entitlement(customer,true);
 // A dedicated existing record stays visible throughout the expiry/renewal sequence.
 await run("INSERT INTO app_state(tenant_id,version,state_json) VALUES(?,1,?) ON CONFLICT(tenant_id) DO UPDATE SET state_json=excluded.state_json",customer.tenant,JSON.stringify({syntheticActivationFixture:'retain'}));
 const stateBefore=(await call('/api/state',{session:customer}));assert.equal(stateBefore.status,200);assert.equal(stateBefore.data.state.syntheticActivationFixture,'retain');
 // Advance one fixture's clock by moving only its isolated trial end into the past;
 // this is a local fixture operation, no production clock change.
 await run("UPDATE subscriptions SET trial_ends_at=datetime('now','-1 second') WHERE tenant_id=?",customer.tenant);
 await billing(customer,'expired',false,'starter');await entitlement(customer,false);
 const stateExpired=await call('/api/state',{session:customer});assert.equal(stateExpired.status,200);assert.deepEqual(stateExpired.data,stateBefore.data);
 // Pending order, replay, no transfer; no access until an independent synthetic reviewer attests.
 const order=await checkout(customer,'trial-checkout-747-0001');
 const duplicateOrder=await checkout(customer,'trial-checkout-747-0001');assert.equal(duplicateOrder.id,order.id);
 assert.equal(await count('payment_orders','tenant_id=?',customer.tenant),1);
 assert.equal((await submit(other,order,'SYNTHETIC-OTHER-0001','other-submit-747-0001')).status,404);
 const sent=await submit(customer,order,'SYNTHETIC-CUSTOMER-0001','customer-submit-747-0001');assert.equal(sent.status,201);const sid=sent.data.submissionId;
 await billing(customer,'expired',false,'starter');await entitlement(customer,false);
 assert.equal((await approval(customer,sid,'SYNTHETIC-BANK-0001')).status,403);
 assert.equal((await approval(admin,sid,'SYNTHETIC-BANK-0001',{bankFundsConfirmed:false})).status,400);
 assert.equal((await approval(admin,sid,'SYNTHETIC-BANK-0001',{bankAmountMatched:false})).status,400);
 assert.equal((await approval(admin,sid,'SYNTHETIC-BANK-0001',{bankTransactionMatched:false})).status,400);
 assert.equal(await count('payment_fulfillments','tenant_id=?',customer.tenant),0);
 const activated=await approval(admin,sid,'SYNTHETIC-BANK-0001');
 assert.equal(activated.status,200,JSON.stringify({step:'approval',status:activated.status,error:activated.data.error}));assert.equal(activated.data.activated,true);
 const paid=await billing(customer,'active',true,'business');assert.ok(paid.current_period_ends_at);await entitlement(customer,true);
 assert.equal(await count('payment_fulfillments','tenant_id=? AND fulfillment_status=?',customer.tenant,'applied'),1);
 assert.equal(await count('manual_payment_events',"tenant_id=? AND event_type='approved_and_activated'",customer.tenant),1);
 assert.equal((await approval(admin,sid,'SYNTHETIC-BANK-0001')).status,409);
 assert.equal((await billing(customer,'active',true,'business')).current_period_ends_at,paid.current_period_ends_at);
 // Paid period expires; account and records remain readable, paid mutation blocked.
 await run("UPDATE subscriptions SET current_period_ends_at=datetime('now','-1 second') WHERE tenant_id=?",customer.tenant);
 await billing(customer,'expired',false,'business');await entitlement(customer,false);
 assert.deepEqual((await call('/api/state',{session:customer})).data,stateBefore.data);
 await run("UPDATE subscriptions SET trial_ends_at=datetime('now','-1 second') WHERE tenant_id=?",other.tenant);
 await billing(other,'expired',false,'starter');await entitlement(other,false);
 const renewal=await checkout(customer,'renewal-checkout-747-0001');assert.notEqual(renewal.id,order.id);
 const submitted=await submit(customer,renewal,'SYNTHETIC-CUSTOMER-0002','renewal-submit-747-0001');assert.equal(submitted.status,201);
 await billing(customer,'expired',false,'business');
 const renewed=await approval(admin,submitted.data.submissionId,'SYNTHETIC-BANK-0002');assert.equal(renewed.status,200,JSON.stringify({step:'renewal',status:renewed.status,error:renewed.data.error}));assert.equal(renewed.data.activated,true);
 await billing(customer,'active',true,'business');await entitlement(customer,true);
 await billing(other,'expired',false,'starter');await entitlement(other,false);
 assert.equal(await count('payment_fulfillments','tenant_id=? AND fulfillment_status=?',customer.tenant,'applied'),2);
 assert.equal(await count('payment_fulfillments','tenant_id=?',other.tenant),0);
 assert.equal(await count('manual_payment_events',"tenant_id=? AND event_type='approved_and_activated'",customer.tenant),2);
 assert.deepEqual((await call('/api/state',{session:customer})).data,stateBefore.data);
 // All sessions revoked; ephemeral database destroyed by t.after even on failure.
 for(const session of [customer,other,admin]){assert.equal((await call('/api/auth/logout',{method:'POST',session,body:{}})).status,200);assert.equal((await call('/api/auth/me',{session})).status,401)}
 assert.equal(await count('sessions'),0);assert.deepEqual(external,[]);
});
