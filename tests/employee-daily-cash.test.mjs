import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash,pbkdf2Sync} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {handleStaffPublic} from '../cloudflare/src/employee-self-service.js';
import {dailyReportTotals,reportingToday,reportCsv} from '../public/js/employee-daily-report-model.mjs';
import {fixture,TENANT,OTHER,EMP,FOREIGN,OWNER,BRANCH,date,before} from './helpers/employee-daily-cash-fixture.mjs';
const staffPath='/public/employee/cash/daily',ownerPath='/api/employee-self-service/cash/daily';
const row=(kind,amountMinor,method='cash',extra={})=>({id:randomUUID(),kind,amountMinor,method,purpose:'Synthetic customer or expense',reference:randomUUID(),...(kind==='expense'?{paidBy:'company',category:'fuel'}:{}),...extra});
const report=(extra={})=>({reportDate:date,locationId:BRANCH,workSummary:'Completed installation',countedMinor:70000,note:'Counted at close',entries:[row('receipt',100000),row('receipt',40000,'bank'),row('receipt',20000,'mobile'),row('expense',10000),row('expense',5000,'cash',{paidBy:'personal'}),row('handover',20000)],expectedRevision:0,requestKey:randomUUID(),...extra});
const submit=(f,b)=>f.call(staffPath,{method:'POST',body:b});
const review=(f,id,revision,decision='approve',note='Opening balance and exceptions checked')=>f.call(ownerPath+'/'+id+'/review',{method:'POST',body:{decision,expectedRevision:revision,note}});

test('cash reconciliation excludes electronic receipts and personal expenses, and never posts a payment',async t=>{
 const f=fixture(t),b=report();const saved=await submit(f,b);assert.equal(saved.status,201,JSON.stringify(saved));
 const r=(await f.call(staffPath)).body.report;
 assert.equal(r.totals.fundsReceivedMinor,160000);assert.equal(r.totals.expensesMinor,15000);assert.equal(r.totals.personalExpensesMinor,5000);
 assert.equal(r.expected_minor,70000);assert.equal(r.varianceMinor,0);assert.equal(r.opening_provisional,1);
 assert.equal(f.sql.prepare('SELECT count(*) n FROM finance_transactions').get().n,0);
 assert.equal((await f.call(ownerPath)).body.items[0].employee_name,'Alice');
});
test('identical submission retry is idempotent; a reused key with changed amounts is rejected',async t=>{
 const f=fixture(t),b=report();assert.equal((await submit(f,b)).status,201);assert.equal((await submit(f,b)).body.replayed,true);
 assert.equal((await submit(f,{...b,countedMinor:1})).status,409);
 assert.equal(f.sql.prepare('SELECT count(*) n FROM employee_daily_cash_reports').get().n,1);assert.equal(f.sql.prepare('SELECT count(*) n FROM employee_daily_cash_history').get().n,1);
});
test('owner can return a report; employee corrects it with a revision and complete history',async t=>{
 const f=fixture(t),b=report(),saved=(await submit(f,b)).body;
 assert.equal((await review(f,saved.id,1,'return','Please recount closing cash')).status,200);
 assert.equal((await submit(f,{...b,countedMinor:75000,expectedRevision:1,requestKey:randomUUID()})).status,409);
 assert.equal((await submit(f,{...b,countedMinor:75000,expectedRevision:2,requestKey:randomUUID()})).status,200);
 const r=(await f.call(staffPath)).body;assert.equal(r.report.revision,3);assert.equal(r.history.length,3);
 assert.equal(JSON.parse(r.history.at(-1).snapshot_json).payload.countedMinor,70000);assert.equal(r.report.varianceMinor,5000);
});
test('owner review requires CSRF, expected revision and explanation for cash exceptions',async t=>{
 const f=fixture(t),saved=(await submit(f,report())).body;
 assert.equal((await f.call(ownerPath+'/'+saved.id+'/review',{method:'POST',validCsrf:false,body:{decision:'approve',expectedRevision:1,note:'Checked'}})).status,403);
 assert.equal((await review(f,saved.id,1,'approve','')).status,400);
 assert.equal((await review(f,saved.id,1)).status,200);assert.equal((await review(f,saved.id,1)).status,409);
 assert.equal((await submit(f,report({expectedRevision:2}))).body.error,'approved_cash_period_locked');
});
test('approved closing balance carries forward and cash advances remain separate from customer receipts',async t=>{
 const f=fixture(t),yesterday=report({reportDate:before(1)}),saved=(await submit(f,yesterday)).body;assert.equal((await review(f,saved.id,1)).status,200);
 assert.equal((await f.call('/api/employee-self-service/cash/advances',{method:'POST',body:{employeeId:EMP,amountMinor:5000,purpose:'Float for installation',occurredOn:date,requestKey:randomUUID()}})).status,201);
 const today=report({countedMinor:145000});assert.equal((await submit(f,today)).status,201);
 const r=(await f.call(staffPath)).body;assert.equal(r.reconciliation.openingMinor,70000);assert.equal(r.reconciliation.advancesMinor,5000);assert.equal(r.report.expected_minor,145000);assert.equal(r.report.opening_provisional,0);
});
test('duplicate references and missing expense receipts are flagged for owner review',async t=>{
 const f=fixture(t),b=report();b.entries[0].reference='REF-123';b.entries[1].reference='ref-123';b.entries[3].reference='';
 const saved=await submit(f,b);assert.deepEqual(saved.body.warnings.sort(),['duplicate_reference','missing_receipt']);
 assert.equal((await review(f,saved.body.id,1,'approve','')).status,400);
});
test('tenant, employee and owner permissions are enforced with Manager deferred',async t=>{
 const f=fixture(t),saved=(await submit(f,report())).body;
 assert.equal((await f.call(ownerPath,{actor:{...f.owner,role:'manager'}})).status,403);
 assert.equal((await f.call(ownerPath+'/'+saved.id,{actor:{...f.owner,tenant_id:OTHER}})).status,404);
 assert.equal((await f.call(staffPath,{actor:{...f.staff,tenant_id:OTHER,employee_id:FOREIGN}})).body.report,null);
 assert.equal((await f.call(staffPath,{method:'POST',validCsrf:false,body:report()})).status,403);
 assert.equal((await submit(f,report({locationId:randomUUID()}))).status,403);
 f.env.THEBE_EMPLOYEE_DAILY_REPORTS_ENABLED='false';assert.equal((await f.call(staffPath)).status,404);
});
test('owner queue includes missing reports, and exports only the owner tenant',async t=>{
 const f=fixture(t);const missing=(await f.call(ownerPath)).body.items[0];assert.equal(missing.status,'missing');assert.equal(missing.employee_id,EMP);assert.deepEqual(missing.assignedBranches,['Gaborone']);
 await submit(f,report());const exported=await f.call(ownerPath+'/export?from='+before(1)+'&to='+date);assert.equal(exported.status,200);assert.equal(exported.body.items.length,1);
 const other=await f.call(ownerPath+'/export?from='+before(1)+'&to='+date,{actor:{...f.owner,tenant_id:OTHER}});assert.equal(other.body.items.length,0);
 assert.match(reportCsv([{...exported.body.items[0],employee_name:'=HYPERLINK("bad")'}]),/"'=HYPERLINK/);
});
test('a concurrent cash movement prevents approval of stale reconciliation',async t=>{
 const f=fixture(t),saved=(await submit(f,report())).body;
 f.race(()=>f.sql.prepare("INSERT INTO employee_cash_entries(id,tenant_id,employee_id,actor_kind,actor_id,kind,amount_minor,category,purpose,occurred_on,idempotency_key,status) VALUES(?,?,?,'manager',?,'advance',100,'advance','Late cash advance',?,?,'approved')").run(randomUUID(),TENANT,EMP,OWNER,date,randomUUID()));
 assert.equal((await review(f,saved.id,1)).status,409);
 assert.equal((await f.call(staffPath)).body.report.status,'submitted');
 assert.equal((await review(f,saved.id,1)).body.error,'cash_reconciliation_changed_return_for_correction');
});
test('an audit storage failure rolls back the complete report submission',async t=>{
 const f=fixture(t);f.sql.exec("CREATE TRIGGER audit_failure BEFORE INSERT ON employee_daily_cash_history BEGIN SELECT RAISE(ABORT,'test audit failure');END;");
 assert.equal((await submit(f,report())).status,503);assert.equal(f.sql.prepare('SELECT count(*) n FROM employee_daily_cash_reports').get().n,0);
});
test('invalid amounts, repeated row ids, impossible dates and future reports fail validation',async t=>{
 const f=fixture(t),b=report();b.entries[0].amountMinor=1.5;assert.equal((await submit(f,b)).status,400);
 const dup=report();dup.entries[1].id=dup.entries[0].id;assert.equal((await submit(f,dup)).status,400);
 assert.equal((await submit(f,report({reportDate:'2026-02-30'}))).status,400);
 assert.equal((await submit(f,report({reportDate:'2099-01-01'}))).status,400);
});
test('reimbursements require approved personal expenses and are recorded once without changing company cash',async t=>{
 const f=fixture(t),b=report(),saved=(await submit(f,b)).body,expense=b.entries.find(e=>e.paidBy==='personal');
 const path=ownerPath+'/'+saved.id+'/reimbursements',payout={paid:true,expenseId:expense.id,amountMinor:expense.amountMinor,method:'bank',reference:'REFUND-001',paidOn:date,requestKey:randomUUID()};
 assert.equal((await f.call(path,{method:'POST',body:payout})).status,409);
 await review(f,saved.id,1);assert.equal((await f.call(path,{method:'POST',body:{...payout,paid:false}})).status,400);
 assert.equal((await f.call(path,{method:'POST',body:payout})).status,201);assert.equal((await f.call(path,{method:'POST',body:payout})).body.replayed,true);
 assert.equal((await f.call(path,{method:'POST',body:{...payout,requestKey:randomUUID()}})).status,409);
 const current=(await f.call(staffPath)).body;assert.equal(current.reimbursements.length,1);assert.equal(current.report.expected_minor,70000);
 assert.equal(f.sql.prepare('SELECT count(*) n FROM finance_transactions').get().n,0);
});
test('schema rejects report and audit rows assigned to another tenant',async t=>{
 const f=fixture(t);const saved=(await submit(f,report())).body;
 assert.throws(()=>f.sql.prepare('UPDATE employee_daily_cash_reports SET tenant_id=? WHERE id=?').run(OTHER,saved.id),/daily_cash_tenant_mismatch/);
 assert.throws(()=>f.sql.prepare("INSERT INTO employee_daily_cash_history(id,report_id,tenant_id,employee_id,revision,action,actor_kind,actor_id,snapshot_json) VALUES(?,?,?,?,1,'submit','employee','foreign','{}')").run(randomUUID(),saved.id,OTHER,FOREIGN),/daily_cash_history_mismatch/);
});
test('owner-issued advances cannot change an approved cash period',async t=>{
 const f=fixture(t),saved=(await submit(f,report())).body;await review(f,saved.id,1);
 const res=await f.call('/api/employee-self-service/cash/advances',{method:'POST',body:{employeeId:EMP,amountMinor:5000,purpose:'Backdated company cash',occurredOn:date,requestKey:randomUUID()}});assert.equal(res.status,409);
});
test('competing owner decisions produce one transition and one audit revision',async t=>{
 const f=fixture(t),saved=(await submit(f,report())).body;
 const results=await Promise.all([review(f,saved.id,1),review(f,saved.id,1,'return','Please recount the closing cash')]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.equal(f.sql.prepare('SELECT count(*) n FROM employee_daily_cash_history').get().n,2);
});
test('cash reconciliation retains existing cash expenses without counting them twice',async t=>{
 const f=fixture(t);await f.call('/public/employee/cash/expenses',{method:'POST',body:{amountMinor:1000,purpose:'Previously reported fuel',category:'fuel',occurredOn:date,requestKey:randomUUID(),receiptReference:'PREVIOUS-001',jobReference:''}});
 const saved=await submit(f,report({countedMinor:69000}));assert.equal(saved.status,201);
 const r=(await f.call(staffPath)).body.report;assert.equal(r.expected_minor,69000);assert.equal(r.totals.previouslyReportedExpensesMinor,1000);assert.equal(r.totals.expensesMinor,16000);
});
test('additive schema can be reapplied and preserves tenant deletion and existing records',async t=>{
 const f=fixture(t);await submit(f,report());const {readFileSync}=await import('node:fs');f.sql.exec(readFileSync(new URL('../cloudflare/migrations/20261209_employee_daily_cash_reports.sql',import.meta.url),'utf8'));
 assert.equal(f.sql.prepare('SELECT count(*) n FROM employee_daily_cash_reports').get().n,1);
 f.sql.prepare('DELETE FROM tenants WHERE id=?').run(TENANT);assert.equal(f.sql.prepare('SELECT count(*) n FROM employee_daily_cash_reports').get().n,0);assert.equal(f.sql.prepare('SELECT count(*) n FROM employee_daily_cash_history').get().n,0);
});


test('private link cash requires matching employee credential and scoped expiring capability, with atomic revocation protection',async t=>{
 const f=fixture(t),token='aB_'.repeat(14)+'Z',accessId=randomUUID(),accountId=randomUUID(),password='Synthetic cash password#123';
 const hash=v=>createHash('sha256').update(v).digest('hex');
 f.sql.exec('ALTER TABLE tenants ADD COLUMN name TEXT; ALTER TABLE employee_reporting_access ADD COLUMN id TEXT; ALTER TABLE employee_reporting_access ADD COLUMN token_hash TEXT;');
 f.sql.prepare('UPDATE employee_reporting_access SET id=?,token_hash=? WHERE tenant_id=? AND employee_id=?').run(accessId,hash(token),TENANT,EMP);
 f.sql.exec(readFileSync(new URL('../cloudflare/migrations/20261108_employee_self_service.sql',import.meta.url),'utf8'));
 const salt=Buffer.alloc(16,7),stored='staff-pbkdf2$240000$'+salt.toString('hex')+'$'+pbkdf2Sync(password,salt,240000,32,'sha256').toString('hex');
 f.sql.prepare('INSERT INTO employee_portal_accounts(id,tenant_id,employee_id,email,password_hash) VALUES(?,?,?,?,?)').run(accountId,TENANT,EMP,'alice@example.invalid',stored);
 Object.assign(f.env,{THEBE_STAFF_PORTAL_ENABLED:'true',SESSION_SECRET:'synthetic-test',PUBLIC_RATE_LIMITER:{}});
 async function call(path,{method='GET',body,link=token,session,csrf,allowOrigin=true,allowRate=true,cookie}={}){
  const url=new URL(path,'https://example.invalid'),headers={'content-type':'application/json',...(link?{'x-reporting-link':link}:{}),...(session?{'x-report-cash-session':session}:{}),...(csrf?{'x-staff-csrf':csrf}:{}),...(cookie?{cookie}:{})};
  const request=new Request(url,{method,headers,...(body?{body:JSON.stringify(body)}:{})});
  const res=await handleStaffPublic({request,url,env:f.env,json:(b,status=200,h={})=>Response.json(b,{status,headers:h}),readJson:r=>r.json(),id:randomUUID,requestOriginAllowed:()=>allowOrigin,edgeScopedRateLimit:async()=>({ok:allowRate}),rateLimitResponse:()=>Response.json({error:'rate_limit'},{status:429})});
  return {status:res.status,body:await res.json(),cookie:res.headers.get('set-cookie')};
 }
 assert.equal((await call(staffPath)).status,200);
 assert.equal((await call(staffPath,{link:'b'.repeat(64)})).status,403);
 assert.equal((await call(staffPath,{allowOrigin:false})).status,403);
 assert.equal((await call(staffPath,{allowRate:false})).status,429);
 assert.equal((await call('/public/employee/me')).status,403);
 assert.equal((await call(staffPath,{method:'POST',body:report({locationId:randomUUID()})})).status,403);
 assert.equal((await call('/public/employee/login',{method:'POST',body:{password:'wrong synthetic password'}})).status,403);
 assert.equal((await call('/public/employee/login',{method:'POST',body:{password},allowRate:false})).status,429);
 assert.equal((await call('/public/employee/login',{method:'POST',body:{password},allowOrigin:false})).status,403);
 const verified=await call('/public/employee/login',{method:'POST',body:{password}});
 assert.equal(verified.status,200);assert.equal(verified.cookie,null);
 const session=verified.body.cashSession,csrf=verified.body.csrfToken;
 assert.equal((await call(staffPath,{session})).status,200);
 assert.equal((await call('/public/employee/me',{session})).status,403);
 assert.equal((await call('/public/employee/me',{link:null,cookie:'__Host-thebe_staff_session='+session})).status,401);
 assert.equal((await call(staffPath,{session,link:'b'.repeat(64)})).status,403);
 assert.equal((await call(staffPath,{method:'POST',session,body:report()})).status,403);
 assert.equal((await call(staffPath,{method:'POST',session,csrf,body:report({locationId:randomUUID()})})).status,403);
 const saved=await call(staffPath,{method:'POST',body:report()});assert.equal(saved.status,201,JSON.stringify(saved));
 assert.equal((await call(staffPath,{session})).body.report.id,saved.body.id);
 assert.equal((await f.call(ownerPath)).body.items[0].id,saved.body.id);
 f.race(()=>f.sql.prepare("UPDATE employee_reporting_access SET status='revoked' WHERE id=?").run(accessId));
 const raced=await call(staffPath,{method:'POST',body:report({expectedRevision:1,countedMinor:123})});
 assert.equal(raced.status,403);
 assert.equal(f.sql.prepare('SELECT revision FROM employee_daily_cash_reports').get().revision,1);
 assert.equal((await call(staffPath,{session})).status,403);
 assert.equal((await call(staffPath)).status,403);
 f.sql.prepare("UPDATE employee_reporting_access SET status='active' WHERE id=?").run(accessId);
 f.sql.exec("UPDATE employee_portal_sessions SET expires_at=datetime('now','-1 minute')");
 assert.equal((await call(staffPath,{session})).status,403);
 // PIN migration is additive; existing password verification above still worked without it.
 f.sql.exec(readFileSync(new URL('../cloudflare/migrations/20261216_employee_reporting_cash_pin.sql',import.meta.url),'utf8'));
 const login=body=>call('/public/employee/login',{method:'POST',body});
 assert.equal((await login({pin:'8264'})).status,403);
 assert.equal((await login({password,newPin:'1234'})).status,400);
 assert.equal((await login({password,newPin:'826405'})).status,400);
 assert.equal((await login({password,newPin:'1111'})).status,400);
 assert.equal((await login({password:'wrong synthetic password',newPin:'8264'})).status,403);
 const enrolled=await login({password,newPin:'8264'});assert.equal(enrolled.status,200);assert.equal(enrolled.cookie,null);
 const pinRow=f.sql.prepare('SELECT * FROM employee_report_cash_pins WHERE account_id=?').get(accountId);
 assert.ok(pinRow.pin_hash.startsWith('staff-pbkdf2$240000$'));assert.match(pinRow.pin_hash,/^staff-pbkdf2\$240000\$[a-f0-9]{32}\$[a-f0-9]{64}$/);
 assert.equal((await login({pin:'8265'})).status,403);
 assert.equal(f.sql.prepare('SELECT attempts FROM employee_report_cash_pins WHERE account_id=?').get(accountId).attempts,1);
 const good=await login({pin:'8264'});assert.equal(good.status,200);
 assert.equal(f.sql.prepare('SELECT attempts FROM employee_report_cash_pins WHERE account_id=?').get(accountId).attempts,0);
 assert.equal((await call(staffPath,{session:good.body.cashSession})).status,200);
 assert.equal((await call('/public/employee/me',{session:good.body.cashSession})).status,403);
 for(let i=0;i<3;i++)assert.equal((await login({pin:'8265'})).status,403);
 assert.equal((await login({pin:'8264'})).status,403);
 assert.equal(f.sql.prepare('SELECT attempts FROM employee_report_cash_pins WHERE account_id=?').get(accountId).attempts,3);
 const reset=await login({password,newPin:'9158'});assert.equal(reset.status,200);
 assert.equal((await call(staffPath,{session:good.body.cashSession})).status,403);
 assert.equal((await login({pin:'8264'})).status,403);
 const newGood=await login({pin:'9158'});assert.equal(newGood.status,200);
 f.sql.prepare('UPDATE employee_portal_accounts SET password_hash=? WHERE id=?').run(stored+'changed',accountId);
 assert.equal((await login({pin:'9158'})).status,403);
 assert.equal((await call(staffPath,{session:newGood.body.cashSession})).status,403);
 assert.equal(f.sql.prepare('SELECT count(*) n FROM employee_report_cash_pins').get().n,0);
 assert.equal(f.sql.prepare('SELECT count(*) n FROM finance_transactions').get().n,0);
});
