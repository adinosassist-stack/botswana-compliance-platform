import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {vendorSubscriptionCurrent} from '../server/vendor-retail-store.mjs';
const worker=readFileSync(new URL('../cloudflare/src/worker.js',import.meta.url),'utf8');
const start=worker.indexOf('async function tenantPlan('),end=worker.indexOf('async function usageValue(',start);
assert.ok(start>=0&&end>start);
const functions=new Function(worker.slice(start,end)+';return {tenantPlan,entitlement,requireEntitlement,billingStatusView};')();
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE subscriptions(tenant_id TEXT PRIMARY KEY,plan TEXT,status TEXT,trial_ends_at TEXT,current_period_ends_at TEXT);
 CREATE TABLE entitlement_overrides(tenant_id TEXT,feature_key TEXT,enabled INTEGER,limit_value INTEGER,expires_at TEXT,PRIMARY KEY(tenant_id,feature_key));
 CREATE TABLE plan_entitlements(plan TEXT,feature_key TEXT,enabled INTEGER,limit_value INTEGER,PRIMARY KEY(plan,feature_key));
 INSERT INTO plan_entitlements VALUES('business','core_compliance',1,10),('starter','core_compliance',1,2),('business','disabled',0,NULL);`);
 const env={DB:{prepare(sql){return {bind(...args){return {async first(){return db.prepare(sql).get(...args)??null}}}}}}};
 const dates=db.prepare("SELECT datetime('now','+1 hour') future,datetime('now','-1 hour') past,datetime('now') now").get();
 const sub=(tenant,status,trial,paid,plan='business')=>db.prepare('INSERT OR REPLACE INTO subscriptions VALUES(?,?,?,?,?)').run(tenant,plan,status,trial,paid);
 const override=(tenant,enabled,expires)=>db.prepare('INSERT OR REPLACE INTO entitlement_overrides VALUES(?,?,?,?,?)').run(tenant,'core_compliance',enabled,7,expires);
 return {db,env,dates,sub,override};
}
for(const [label,status,trialKey,paidKey,allowed] of [
 ['current trial','trialing','future',null,true],['expired trial','trialing','past',null,false],['boundary trial','trialing','now',null,false],['current paid','active','past','future',true],['expired paid','active','future','past',false],['paused current paid','paused',null,'future',false],['cancelled','cancelled',null,'future',false],['null timestamps','active',null,null,false],['trial with invalid timestamp','trialing','malformed',null,false],['active with invalid date','active',null,'malformed',false]
])test(label,async()=>{const f=fixture();try{
 const t=trialKey==='malformed'?'not-a-date':f.dates[trialKey]??null;
 const p=paidKey==='malformed'?'not-a-date':f.dates[paidKey]??null;
 f.sub('a',status,t,p);const result=await functions.requireEntitlement(f.env,'a','core_compliance');
 assert.equal(result.ok,allowed);
 assert.equal(await vendorSubscriptionCurrent(f.env.DB,'a'),allowed,'Vendor must share the canonical subscription-period boundary');
 const view=functions.billingStatusView(await functions.tenantPlan(f.env,'a'));
 assert.equal(view.status,!allowed&&['active','trialing'].includes(status)?'expired':status);
 assert.equal(view.recorded_status,status);
 assert.equal(f.db.prepare('SELECT status FROM subscriptions WHERE tenant_id=?').get('a').status,status,'display must not modify the subscription');
 if(!allowed)assert.equal(result.entitlement.source,'subscription_period_inactive');
 }finally{f.db.close()}});
test('missing subscription denies plan access',async()=>{const f=fixture();try{assert.equal((await functions.requireEntitlement(f.env,'missing','core_compliance')).ok,false)}finally{f.db.close()}});
test('explicit valid override retains entitlement on expired trial, expired override does not',async()=>{const f=fixture();try{f.sub('a','trialing',f.dates.past,null);f.override('a',1,'2099-01-01T00:00:00Z');assert.equal((await functions.requireEntitlement(f.env,'a','core_compliance')).ok,true);f.override('a',1,'2000-01-01T00:00:00Z');assert.equal((await functions.requireEntitlement(f.env,'a','core_compliance')).ok,false)}finally{f.db.close()}});
test('explicit disabling override preserves denial on current paid plan',async()=>{const f=fixture();try{f.sub('a','active',null,f.dates.future);f.override('a',0,null);assert.equal((await functions.requireEntitlement(f.env,'a','core_compliance')).ok,false)}finally{f.db.close()}});
test('renewal of exact tenant restores paid entitlement and leaves second tenant denied',async()=>{const f=fixture();try{f.sub('a','active',null,f.dates.past);f.sub('b','trialing',f.dates.past,null);assert.equal((await functions.requireEntitlement(f.env,'a','core_compliance')).ok,false);f.sub('a','active',null,f.dates.future);assert.equal((await functions.requireEntitlement(f.env,'a','core_compliance')).ok,true);assert.equal((await functions.requireEntitlement(f.env,'b','core_compliance')).ok,false);assert.equal((await functions.entitlement(f.env,'a','disabled')).enabled,false)}finally{f.db.close()}});
test('owner entitlement UI reports effective plan rights and monthly grants are guarded',()=>{assert.match(worker,/periodCurrent:tp\.periodCurrent,entitlements:\(rows\.results\|\|\[\]\)\.map\(row=>\(\{\.\.\.row,enabled:tp\.periodCurrent\?row\.enabled:0\}\)\)/);assert.match(worker,/if\(plan\.periodCurrent\)await ensureMonthlyAiGrant/);assert.match(worker,/async function currentPlan\(env,tenantId\)\{\s*return tenantPlan\(env,tenantId\)/);});
test('owner billing route reports effective expiry from the same authoritative period check',()=>{
 const route=worker.split('\n').find(line=>line.includes('url.pathname==="/api/billing/status"'));
 assert.ok(route?.includes('if(!roleAllowed(a,"owner"))return json({error:"forbidden"},403)'));
 assert.ok(route?.includes('return json(billingStatusView(await tenantPlan(env,a.tenant_id)))'));
});
