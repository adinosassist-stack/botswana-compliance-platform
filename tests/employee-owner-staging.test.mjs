import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createEmployeeCashStagingEntry,ownerDailyStagingRoute} from '../cloudflare/src/employee-cash-authenticated-staging-entry.js';
import {createEmployeeFixtureIdentity, removeEmployeeFixtures, runWithEmployeeCashFixtures, seedEmployeeFixtures} from '../cloudflare/src/employee-cash-staging-fixtures.js';
import {runEmployeeOwnerStagingAcceptance} from "../cloudflare/src/employee-owner-staging-acceptance.js";
const database='adfa3871-5ecf-4672-8d2f-be9b142d5fc1',origin='https://employee-cash-staging.internal';
function fixture(t,{ownerSchema=true}={}){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());sql.exec(readFileSync('cloudflare/schema.sql','utf8'));
 for(const file of ['044_v79_finance_reconciliation.sql','20261108_employee_self_service.sql','20261118_employee_cash_reports.sql','057_v157_business_memory_money_intelligence.sql','20261209_employee_daily_cash_reports.sql'])sql.exec(readFileSync('cloudflare/migrations/'+file,'utf8'));
 sql.exec("CREATE TABLE employee_self_service_staging_identity(id INTEGER PRIMARY KEY,database_id TEXT,environment TEXT)");sql.prepare("INSERT INTO employee_self_service_staging_identity VALUES(1,?,'employee-self-service-isolated')").run(database);
 if(ownerSchema)sql.exec('BEGIN;'+readFileSync('cloudflare/staging/employee-owner-authentication-CANDIDATE.sql','utf8')+'COMMIT;');
 let queue=Promise.resolve();const statements=[];
 const DB={prepare(text){return {bind(...args){const q=sql.prepare(text),run=async()=>{statements.push(text);if(/^\s*SELECT\b/i.test(text)||/RETURNING/i.test(text)){const results=q.all(...args);return {results,meta:{changes:/RETURNING/i.test(text)?results.length:0}};}const r=q.run(...args);return {results:[],meta:{changes:Number(r.changes)}};};return {first:async()=>q.get(...args)||null,all:async()=>({results:q.all(...args)}),run};},first:async()=>sql.prepare(text).get()||null,all:async()=>({results:sql.prepare(text).all()})};},async batch(items){const job=queue.then(async()=>{sql.exec('BEGIN');try{const out=[];for(const q of items)out.push(await q.run());sql.exec('COMMIT');return out;}catch(e){sql.exec('ROLLBACK');throw e;}});queue=job.catch(()=>{});return job;}};
 const env={DB,APP_ENV:'staging',DEPLOYMENT_PROFILE:'employee-cash-authenticated-staging',STAFF_STAGING_D1_ID:database,STAFF_STAGING_SOURCE_SHA:'a'.repeat(40),PUBLIC_ORIGIN:origin,PUBLIC_APP_URL:origin,THEBE_STAFF_PORTAL_ENABLED:'true',THEBE_EMPLOYEE_CASH_ENABLED:'true',STAFF_STAGING_REPORTS_ENABLED:'true',STAFF_STAGING_OWNER_DAILY_ENABLED:'true',THEBE_EMPLOYEE_DAILY_REPORTS_ENABLED:'true',THEBE_PROACTIVE_ALERTS_ENABLED:'true',SESSION_SECRET:'synthetic-session-secret-not-used-remotely-123456789',AUDIT_INTEGRITY_SECRET:'synthetic-audit-secret-not-used-remotely-123456789',PUBLIC_RATE_LIMITER:{limit:async()=>({success:true})},REGISTRATION_MODE:'hold',PAYMENT_PROVIDER:'none'};
 const entry=createEmployeeCashStagingEntry(),requests=[];
 env.EMPLOYEE_CASH_STAGING={async fetch(request){requests.push({method:request.method,path:new URL(request.url).pathname});const pending=[];const response=await entry.fetch(request,env,{waitUntil:p=>pending.push(p)});await Promise.all(pending);return response;}};
 return {sql,env,entry,statements,requests};
}
test('private owner mode uses real signed-in sessions, daily corrections, suggestions and complete cleanup',async t=>{
 const f=fixture(t),result=await runWithEmployeeCashFixtures(f.env,{ownerDaily:true});assert.equal(result.result,'PASS');assert.equal(result.ownerSession,true);assert.equal(result.managerSession,false);assert.equal(result.dailyReportConcurrency,true);assert.equal(result.ownerSuggestions,true);
 for(const table of ['tenants','users','memberships','sessions','employees','employee_portal_accounts','employee_portal_sessions','employee_daily_cash_reports','employee_daily_cash_history','employee_daily_reimbursements','employee_daily_cash_state','business_memory_items','business_memory_events','notification_outbox'])assert.equal(f.sql.prepare('SELECT count(*) n FROM '+table).get().n,0,table+' cleanup');
 assert.equal(f.sql.prepare('SELECT count(*) n FROM finance_transactions').get().n,0);assert.equal(f.requests.some(x=>/manager|payments|ai\/advisor/.test(x.path)),false);
});
test('new private routes require exact methods, origin and all three opt-in flags before storage',async t=>{
 const f=fixture(t);for(const flag of ['STAFF_STAGING_OWNER_DAILY_ENABLED','THEBE_EMPLOYEE_DAILY_REPORTS_ENABLED','THEBE_PROACTIVE_ALERTS_ENABLED']){const env={...f.env,[flag]:'false'};const r=await f.entry.fetch(new Request(origin+'/api/ai/operator/attention'),env,{});assert.equal(r.status,404);}
 assert.equal((await f.entry.fetch(new Request('https://wrong.invalid/api/ai/operator/attention'),f.env,{})).status,404);
 for(const [method,path] of [['DELETE','/api/ai/operator/attention'],['GET','/api/ai/operator/attention/settings'],['POST','/api/ai/advisor'],['POST','/api/workspace/managers/invitations'],['GET','/public/employee/cash/daily/extra'],['GET','/api/employee-self-service/cash/daily/no-id']])assert.equal(ownerDailyStagingRoute(method,path),false,method+' '+path);
 assert.equal((await f.entry.fetch(new Request(origin+'/api/ai/operator/attention'),f.env,{})).status,401);
});
test('missing owner reporting schema fails before creating synthetic accounts',async t=>{
 const f=fixture(t);f.sql.exec('DROP TABLE notification_outbox');await assert.rejects(runWithEmployeeCashFixtures(f.env,{ownerDaily:true}),/Owner daily reporting staging schema required/);assert.equal(f.sql.prepare('SELECT count(*) n FROM tenants').get().n,0);
});
test('legacy reporting mode retains its existing acceptance behavior',async t=>{
 const f=fixture(t,{ownerSchema:false});for(const key of ['STAFF_STAGING_OWNER_DAILY_ENABLED','THEBE_EMPLOYEE_DAILY_REPORTS_ENABLED','THEBE_PROACTIVE_ALERTS_ENABLED'])f.env[key]='false';
 const result=await runWithEmployeeCashFixtures(f.env,{reporting:true});assert.equal(result.result,'PASS');assert.equal(result.managerSession,true);assert.equal(result.reportConcurrency,true);assert.equal(result.syntheticCleanup,true);
});
test('Manager-only staging authentication is rejected before fixture writes',async t=>{
 const f=fixture(t,{ownerSchema:false}),sql=readFileSync('cloudflare/staging/employee-cash-authentication.sql','utf8');f.sql.exec('DROP TABLE sessions;DROP TABLE memberships;'+sql.slice(sql.indexOf('CREATE TABLE memberships'),sql.indexOf('CREATE TABLE auth_rate_limits')));
 await assert.rejects(runWithEmployeeCashFixtures(f.env,{ownerDaily:true}),/Owner session staging schema required/);assert.equal(f.sql.prepare('SELECT count(*) n FROM tenants').get().n,0);
});
test('staging auth candidate refuses a nonempty or wrong database and rolls back atomically',async t=>{
 for(const kind of ['nonempty','wrong-database']){
  const f=fixture(t,{ownerSchema:false}),before=f.sql.prepare("SELECT sql FROM sqlite_master WHERE name='memberships'").get().sql;
  if(kind==='nonempty'){f.sql.exec("INSERT INTO tenants(id,name) VALUES('retained','Retained');INSERT INTO users(id,email) VALUES('retained','retained@example.test');INSERT INTO memberships(tenant_id,user_id,role,status) VALUES('retained','retained','owner','active')");}else f.sql.exec("UPDATE employee_self_service_staging_identity SET database_id='wrong'");
  f.sql.exec('BEGIN');assert.throws(()=>f.sql.exec(readFileSync('cloudflare/staging/employee-owner-authentication-CANDIDATE.sql','utf8')),/CHECK constraint failed/);f.sql.exec('ROLLBACK');
  assert.equal(f.sql.prepare("SELECT sql FROM sqlite_master WHERE name='memberships'").get().sql,before);assert.equal(f.sql.prepare("SELECT count(*) n FROM sqlite_master WHERE name='employee_owner_auth_empty_guard'").get().n,0);
  if(kind==='nonempty')assert.equal(f.sql.prepare('SELECT count(*) n FROM memberships').get().n,1);
 }
});
test('incomplete tenant and concurrency guards prevent fixture creation',async t=>{
 const f=fixture(t);f.sql.exec('DROP TRIGGER daily_cash_state_employee_cash_entries_insert');await assert.rejects(runWithEmployeeCashFixtures(f.env,{ownerDaily:true}),/staging guards required/);assert.equal(f.sql.prepare('SELECT count(*) n FROM tenants').get().n,0);
});
test('failed acceptance removes only its synthetic tenant data',async t=>{
 const f=fixture(t);f.sql.exec("INSERT INTO tenants(id,name) VALUES('retained','Unrelated synthetic tenant')");const service=f.env.EMPLOYEE_CASH_STAGING;
 f.env.EMPLOYEE_CASH_STAGING={fetch:r=>new URL(r.url).pathname==='/public/employee/cash/daily'&&r.method==='POST'?Response.json({error:'synthetic_failure'},{status:503}):service.fetch(r)};
 await assert.rejects(runWithEmployeeCashFixtures(f.env,{ownerDaily:true}),/owner daily endpoint HTTP 503/);
 assert.deepEqual(f.sql.prepare('SELECT id FROM tenants').all().map(r=>r.id),['retained']);
 for(const table of ['users','memberships','sessions','employees','employee_portal_accounts','employee_portal_sessions','business_memory_items','business_memory_events','notification_outbox'])assert.equal(f.sql.prepare('SELECT count(*) n FROM '+table).get().n,0,table);
});
test('private owner mode rejects Manager and non-synthetic sessions and honors revocation',async t=>{
 const {createHmac}=await import('node:crypto');const f=fixture(t,{ownerSchema:false});f.sql.exec("INSERT INTO tenants(id,name) VALUES('tenant','Synthetic boundary')");
 for(const [id,role,email,expected] of [['manager','manager','manager@example.test',403],['real','owner','owner@example.com',403],['owner','owner','owner@example.test',200]]){
  f.sql.prepare('INSERT INTO users(id,email) VALUES(?,?)').run(id,email);f.sql.prepare("INSERT INTO memberships(tenant_id,user_id,role,status) VALUES('tenant',?,?,'active')").run(id,role);
  const raw='synthetic-session-'+id,hash=createHmac('sha256',f.env.SESSION_SECRET).update(raw).digest('hex');f.sql.prepare("INSERT INTO sessions(token_hash,public_id,user_id,tenant_id,role,session_generation,csrf_token,expires_at,last_seen_at) VALUES(?,?,?,'tenant',?,0,'csrf',datetime('now','+1 day'),CURRENT_TIMESTAMP)").run(hash,id,id,role);
  const request=()=>new Request(origin+'/api/ai/operator/attention',{headers:{origin,cookie:'__Host-bw_session='+raw}});assert.equal((await f.entry.fetch(request(),f.env,{})).status,expected);
  if(id==='owner'){f.sql.exec("UPDATE memberships SET status='disabled' WHERE user_id='owner'");assert.equal((await f.entry.fetch(request(),f.env,{})).status,401);}
 }
});

test("browser fixtures survive enrollment and are removed by deferred teardown", async t => {
 const f=fixture(t),mode={reporting:true,ownerDaily:true};
 const tenantId=crypto.randomUUID(),identity=createEmployeeFixtureIdentity({...mode,browserTenantId:tenantId});
 assert.equal(identity.manager.email,`owner-${tenantId}@example.test`);
 assert.equal(identity.employee.email,`employee-${tenantId}@example.test`);
 assert.ok(!JSON.stringify(identity).includes("password"));
 const enrolled=await seedEmployeeFixtures(f.env,identity,{...mode,ownerPassword:"a".repeat(48),employeePassword:"b".repeat(48)});
 try {
  await runEmployeeOwnerStagingAcceptance(f.env.EMPLOYEE_CASH_STAGING,{
   owner:enrolled.manager,otherOwner:identity.otherManager,employee:enrolled.employee,
   reportLocation:identity.reportLocation,enrollmentOnly:true,
  });
  assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM employee_portal_accounts").get().n,1);
  assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM tenants").get().n,2);
  assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM employee_daily_cash_reports").get().n,0);
  const schedule=JSON.parse(f.sql.prepare("SELECT kpi_json FROM daily_employee_reports WHERE tenant_id=?").get(tenantId).kpi_json);
  assert.equal(schedule.jobs.length,2);
  assert.equal(schedule.jobs[0].readiness,"blocked");
 } finally {
  await removeEmployeeFixtures(f.env,identity,mode);
 }
 assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM tenants").get().n,0);
 assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM employee_portal_accounts").get().n,0);
});


test("direct-entry browser fixture stores only a digest and starts with an empty report", async t => {
 const {createHash,randomBytes}=await import("node:crypto");
 const f=fixture(t),mode={reporting:true,ownerDaily:true};
 const identity=createEmployeeFixtureIdentity({...mode,browserTenantId:crypto.randomUUID()});
 const raw=randomBytes(32).toString("hex"),reportingLinkHash=createHash("sha256").update(raw).digest("hex");
 await assert.rejects(seedEmployeeFixtures(f.env,identity,{...mode,reportingLinkHash:"invalid"}),/Invalid isolated reporting-link fixture/);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM tenants").get().n,0);
 await seedEmployeeFixtures(f.env,identity,{...mode,reportingLinkHash});
 try {
  const row=f.sql.prepare("SELECT token_hash,tenant_id,employee_id,location_id,status FROM employee_reporting_access").get();
  assert.equal(row.token_hash,reportingLinkHash);assert.notEqual(row.token_hash,raw);
  assert.equal(row.tenant_id,identity.tenantId);assert.equal(row.employee_id,identity.employee.id);assert.equal(row.location_id,identity.reportLocation);assert.equal(row.status,"active");
  assert.equal(f.sql.prepare("SELECT count(*) n FROM daily_employee_reports").get().n,0);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM employee_daily_cash_reports").get().n,0);
 } finally {await removeEmployeeFixtures(f.env,identity,mode);}
 assert.equal(f.sql.prepare("SELECT count(*) n FROM employee_reporting_access").get().n,0);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM entitlement_overrides").get().n,0);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM tenants").get().n,0);
});
