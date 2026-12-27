import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {proactiveFixture,TENANT,OTHER,EMP,OWNER,BRANCH,date} from './helpers/owner-proactive-fixture.mjs';
import {runOwnerAttentionSweep,quietAt} from '../cloudflare/src/owner-proactive-attention.js';
const check=f=>f.attention('/refresh',{method:'POST',body:{}});
const items=async f=>(await f.attention()).body.items;

test('proactive suggestions are opt-in and owner-only with CSRF and tenant isolation',async t=>{
 const f=proactiveFixture(t);assert.equal((await f.attention()).body.settings.enabled,false);await check(f);assert.equal((await items(f)).length,0);
 assert.equal((await f.attention('',{actor:{...f.owner,role:'manager'}})).status,403);
 assert.equal((await f.attention('/refresh',{method:'POST',body:{},validCsrf:false})).status,403);
 await f.optIn();f.invoice();await check(f);assert.ok((await items(f)).length>0);
 assert.equal((await f.attention('',{actor:{...f.owner,tenant_id:OTHER}})).body.items.length,0);
 f.env.THEBE_PROACTIVE_ALERTS_ENABLED='false';assert.equal((await f.attention()).status,404);
});
test('overdue amounts use canonical allocations and one continuing notification',async t=>{
 const f=proactiveFixture(t);await f.optIn();f.invoice({allocated:40000});await check(f);await check(f);
 const signals=await items(f),invoice=signals.find(x=>x.kind==='overdue_invoice');assert.equal(invoice.facts.overdueMinor,60000);assert.match(invoice.detail,/P600\.00/);
 assert.equal(signals.filter(x=>x.kind==='overdue_invoice').length,1);assert.equal(invoice.executionAllowed,false);assert.equal(invoice.evidence[0].source,'finance_invoices');
});
test('cash variance updates with corrections and resolves only after recorded resolution',async t=>{
 const f=proactiveFixture(t);await f.optIn();const save=await f.call('/public/employee/cash/daily',{method:'POST',body:{reportDate:date,locationId:BRANCH,countedMinor:500,workSummary:'Work complete',note:'',entries:[],expectedRevision:0,requestKey:randomUUID()}});assert.equal(save.status,201);
 await check(f);const old=(await items(f)).find(x=>x.kind==='cash_variance');assert.equal(old.facts.varianceMinor,500);
 assert.equal((await f.attention('/'+old.id+'/resolve',{method:'POST',body:{expectedRevision:old.revision}})).body.error,'condition_still_active');
 await f.call('/api/employee-self-service/cash/daily/'+save.body.id+'/review',{method:'POST',actor:f.owner,body:{decision:'approve',expectedRevision:1,note:'Closing variance investigated and recorded'}});await check(f);
 assert.equal((await items(f)).find(x=>x.id===old.id).state,'resolved');
});
test('missing reports require an opted-in schedule, active employee account and due deadline',async t=>{
 const f=proactiveFixture(t);await f.optIn();f.sql.prepare("INSERT INTO employee_portal_accounts VALUES(?,?,'active')").run(TENANT,EMP);await check(f);
 const missing=(await items(f)).find(x=>x.kind==='missing_report');assert.ok(missing);assert.equal(missing.facts.employeeId,EMP);
 await f.call('/public/employee/cash/daily',{method:'POST',body:{reportDate:date,locationId:BRANCH,countedMinor:0,entries:[],expectedRevision:0,requestKey:randomUUID()}});await check(f);assert.equal((await items(f)).find(x=>x.id===missing.id).state,'resolved');
 const current=await f.attention();await f.attention('/settings',{method:'POST',body:{expectedSettingsId:current.body.settingsId,settings:{...f.settings,scheduleEnabled:false}}});await check(f);assert.equal((await f.attention()).body.sourceAvailability.missing_report.available,false);
});
test('failed sources do not become zero balances or resolve an active issue',async t=>{
 const f=proactiveFixture(t);await f.optIn();f.invoice();await check(f);const old=(await items(f)).find(x=>x.kind==='overdue_invoice');f.sql.exec('DROP TABLE finance_invoice_allocations');await check(f);
 const current=await f.attention();assert.equal(current.body.sourceAvailability.overdue_invoice.available,false);assert.equal(current.body.items.find(x=>x.id===old.id).state,'open');assert.equal(current.body.items.find(x=>x.id===old.id).stale,true);
});
test('dismissal persists until material facts change; snooze is bounded and revision guarded',async t=>{
 const f=proactiveFixture(t);await f.optIn();const id=f.invoice();await check(f);let item=(await items(f)).find(x=>x.kind==='overdue_invoice');
 assert.equal((await f.attention('/'+item.id+'/dismiss',{method:'POST',body:{expectedRevision:item.revision}})).status,200);await check(f);item=(await items(f)).find(x=>x.id===item.id);assert.equal(item.state,'dismissed');
 f.sql.prepare('UPDATE finance_invoices SET total_minor=120000 WHERE id=?').run(id);await check(f);item=(await items(f)).find(x=>x.id===item.id);assert.equal(item.state,'open');
 assert.equal((await f.attention('/'+item.id+'/snooze',{method:'POST',body:{expectedRevision:item.revision,until:new Date(f.now.getTime()+3600000).toISOString()}})).status,200);
 assert.equal((await f.attention('/'+item.id+'/dismiss',{method:'POST',body:{expectedRevision:item.revision}})).status,409);await check(f);assert.equal((await items(f)).find(x=>x.id===item.id).state,'snoozed');
});
test('low-stock watch is opt-in, tenant-scoped, location-aware and source-gated',async t=>{
 const f=proactiveFixture(t);
 assert.equal(f.settings.topics.includes('low_stock'),false,'low-stock monitoring is not enabled by default');
 f.sql.exec("CREATE TABLE operating_locations(tenant_id TEXT,id TEXT,active INTEGER,name TEXT); CREATE TABLE vendor_retail_products(tenant_id TEXT,location_id TEXT,sku TEXT,name TEXT,available_milli INTEGER,reorder_milli INTEGER,revision INTEGER);");
 f.sql.prepare('INSERT INTO operating_locations VALUES(?,?,1,?)').run(TENANT,BRANCH,'Main shop');
 f.sql.prepare('INSERT INTO operating_locations VALUES(?,?,1,?)').run(OTHER,'other-branch','Other shop');
 f.sql.prepare('INSERT INTO vendor_retail_products VALUES(?,?,?,?,?,?,?)').run(TENANT,BRANCH,'SUGAR-1','Sugar',2000,5000,4);
 f.sql.prepare('INSERT INTO vendor_retail_products VALUES(?,?,?,?,?,?,?)').run(OTHER,'other-branch','SUGAR-2','Sugar',0,5000,9);
 await f.optIn({topics:['low_stock']});await check(f);
 let result=await f.attention();assert.equal(result.body.sourceAvailability.low_stock.available,false);
 f.env.THEBE_VENDOR_MODE_ENABLED='true';await check(f);result=await f.attention();
 const low=result.body.items.find(x=>x.kind==='low_stock');assert.ok(low);assert.equal(low.facts.locationId,BRANCH);assert.equal(low.facts.availableMilli,2000);assert.equal(low.facts.reorderMilli,5000);assert.equal(low.evidence[0].source,'vendor_retail_products');
 assert.equal(result.body.items.some(x=>x.facts?.locationId==='other-branch'),false,'other tenant stock is never exposed');
 f.sql.prepare('UPDATE vendor_retail_products SET available_milli=9000,revision=revision+1 WHERE tenant_id=? AND location_id=? AND sku=?').run(TENANT,BRANCH,'SUGAR-1');await check(f);
 assert.equal((await f.attention()).body.items.find(x=>x.id===low.id).state,'resolved');
});

test('quotation follow-ups describe recorded conversion state without inventing customer silence',async t=>{
 const f=proactiveFixture(t);await f.optIn();const id=randomUUID();f.sql.prepare("INSERT INTO quotation_commercial_documents(tenant_id,id,kind,status,revision,document_json,number,total_minor,updated_by,updated_at) VALUES(?,?,'quote','issued',1,'{}','QT-001',10000,?,'2026-01-01 00:00:00')").run(TENANT,id,OWNER);await check(f);
 const alert=(await items(f)).find(x=>x.kind==='quote_followup');assert.ok(alert);assert.match(alert.detail,/Check recorded customer contact/);assert.doesNotMatch(alert.detail,/no response|ignored/);
 f.sql.prepare("INSERT INTO quotation_commercial_documents(tenant_id,id,kind,status,revision,document_json,total_minor,updated_by,source_quote_id) VALUES(?,?,'invoice','draft',1,'{}',10000,?,?)").run(TENANT,randomUUID(),OWNER,id);await check(f);assert.equal((await items(f)).find(x=>x.id===alert.id).state,'resolved');
});
test('existing scheduled sweep checks opted-in owners without an open browser or external delivery',async t=>{
 const f=proactiveFixture(t);await f.optIn();f.invoice();assert.equal((await items(f)).length,0);
 const result=await runOwnerAttentionSweep(f.env,{now:f.now});assert.equal(result.checked,1);assert.ok((await items(f)).some(x=>x.kind==='overdue_invoice'));
 assert.equal(f.sql.prepare("SELECT count(*) n FROM notification_outbox WHERE channel<>'in_app'").get().n,0);
 f.sql.prepare("UPDATE memberships SET status='revoked'").run();const count=f.sql.prepare('SELECT count(*) n FROM notification_outbox').get().n;await runOwnerAttentionSweep(f.env,{now:f.now});assert.equal(f.sql.prepare('SELECT count(*) n FROM notification_outbox').get().n,count);
});
test('quiet hours handle midnight and suggestion settings retain confirmed history',async t=>{
 const f=proactiveFixture(t);assert.equal(quietAt(f.settings,'23:00'),true);assert.equal(quietAt(f.settings,'05:00'),true);assert.equal(quietAt(f.settings,'12:00'),false);
 const saved=await f.optIn();assert.equal(saved.status,200);const stale=await f.attention('/settings',{method:'POST',body:{expectedSettingsId:null,settings:f.settings}});assert.equal(stale.status,409);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM business_memory_events WHERE event_type='confirmed'").get().n,1);
});

test('AI context is freshly verified, owner-scoped and never authorizes execution',async t=>{
 const {buildOwnerAttentionContext}=await import('../cloudflare/src/owner-proactive-attention.js');
 const f=proactiveFixture(t);assert.equal(await buildOwnerAttentionContext(f.env,f.owner,{now:f.now}),null);
 await f.optIn();f.invoice({total:100000,allocated:25000});
 const context=await buildOwnerAttentionContext(f.env,f.owner,{now:f.now});
 const invoice=context.items.find(x=>x.kind==='overdue_invoice');assert.equal(invoice.facts.overdueMinor,75000);assert.match(invoice.ref,/^ATTN-/);assert.equal(context.executionAllowed,false);
 assert.equal(f.sql.prepare('SELECT count(*) n FROM notification_outbox').get().n,0,'AI reads do not create notifications');
 assert.equal(await buildOwnerAttentionContext(f.env,{...f.owner,role:'manager'},{now:f.now}),null);
 assert.equal(await buildOwnerAttentionContext(f.env,{...f.owner,tenant_id:OTHER},{now:f.now}),null);
 f.sql.exec('DROP TABLE finance_invoice_allocations');const failed=await buildOwnerAttentionContext(f.env,f.owner,{now:f.now});assert.equal(failed.sourceAvailability.overdue_invoice.available,false);assert.equal(failed.items.some(x=>x.kind==='overdue_invoice'),false);
 f.sql.exec("UPDATE memberships SET status='revoked'");assert.equal(await buildOwnerAttentionContext(f.env,f.owner,{now:f.now}),null);
});
test('competing settings saves retain one winning version with atomic memory events',async t=>{
 const f=proactiveFixture(t),initial=await f.optIn();
 const results=await Promise.all([7,14].map(days=>f.attention('/settings',{method:'POST',body:{expectedSettingsId:initial.body.settingsId,settings:{...f.settings,quoteFollowUpDays:days}}})));
 assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM business_memory_items WHERE status='active'").get().n,1);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM business_memory_events WHERE event_type='confirmed'").get().n,2);
});
test('AI context compaction retains provenance, unknown sources and accurate omission counts',async()=>{
 const {compactAiAdvisorContext,collectAiAdvisorContextRefs}=await import('../cloudflare/src/ai-advisor-context-compaction.js');
 const attention={available:true,observedAt:new Date().toISOString(),totalSignals:10,omittedSignals:0,executionAllowed:false,sourceAvailability:{overdue_invoice:{available:false,complete:false}},provenanceRule:'Recorded information only; unavailable is unknown.',items:Array.from({length:10},(_,i)=>({ref:'ATTN-'+i,kind:'cash_variance',title:'Review cash variance',detail:'Synthetic data '.repeat(600),facts:{varianceMinor:-500},evidence:[{id:'report-'+i,source:'employee_daily_cash_reports'}]}))};
 const result=compactAiAdvisorContext({ownerAttention:attention});assert.ok(result.bytes<=24576);assert.equal(result.context.ownerAttention.executionAllowed,false);assert.equal(result.context.ownerAttention.sourceAvailability.overdue_invoice.available,false);assert.ok(result.compaction.omittedCounts.ownerAttention>0);
 for(const item of result.context.ownerAttention.items)assert.ok(collectAiAdvisorContextRefs(result.context).has(item.ref));
 assert.equal(result.context.ownerAttention.omittedSignals,10-result.context.ownerAttention.items.length);
});
