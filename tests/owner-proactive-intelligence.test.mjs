import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {proactiveFixture,TENANT,OTHER,EMP,BRANCH,date} from './helpers/owner-proactive-fixture.mjs';
import {runOwnerAttentionSweep} from '../cloudflare/src/owner-proactive-attention.js';
import {installationForecasts} from '../cloudflare/src/owner-installation-intelligence.js';
import {scheduleEntriesFromInput} from '../cloudflare/src/delivery-installation-reminders.js';

const offset=(days,clock='08:00')=>new Date(Date.parse(date+'T'+clock+':00Z')+days*86400000);
const day=days=>offset(days).toISOString().slice(0,10);
const job=(jobReference,values={})=>({jobReference,jobType:'installation',jobStatus:'scheduled',scheduledDate:day(4),...values});
function setup(t){
 const f=proactiveFixture(t);
 f.sql.exec('CREATE TABLE daily_employee_reports(id TEXT PRIMARY KEY,employee_id TEXT,tenant_id TEXT,location_id TEXT,report_date TEXT,kpi_json TEXT,updated_at TEXT)');
 return {...f,report(jobs,{tenant=TENANT,at=day(0),location=BRANCH}={}){
  f.sql.prepare('INSERT INTO daily_employee_reports VALUES(?,?,?,?,?,?,?)').run(randomUUID(),EMP,tenant,location,at,JSON.stringify({jobs}),at+'T07:00:00Z');
 }};
}
const refresh=(f,at)=>f.attention('/refresh',{at,method:'POST',body:{}});
const byKind=(response,kind)=>response.body.items.filter(item=>item.kind===kind&&item.visible);

test('job records accept legacy data and reject partial site and time inputs',()=>{
 assert.deepEqual(scheduleEntriesFromInput(job('Legacy')).entries,[job('Legacy')]);
 assert.equal(scheduleEntriesFromInput(job('Bad site',{site:{latitude:-24.1}})).error,'invalid_installation_site');
 assert.equal(scheduleEntriesFromInput(job('Bad time',{startTime:'12:00',endTime:'10:00'})).error,'invalid_job_time_window');
 assert.deepEqual(scheduleEntriesFromInput(job('Precision',{site:{latitude:-24.6128,longitude:25.9154}})).entries[0].site,{latitude:-24.613,longitude:25.915});
});

test('scheduled sweep uses actual coordinates on D−4 through D0, throttles requests and reports provider failure',async t=>{
 const f=setup(t);
 f.report([job('Site one',{site:{latitude:-24.613,longitude:25.915}}),job('Older record')]);
 f.report([job('Outside window',{scheduledDate:day(5)})],{at:day(-1)});
 f.report([job('Other tenant')],{tenant:OTHER});
 f.env.THEBE_VISUAL_CROSSING_API_KEY='test-weather-key';
 let fail=false;
 const provider=t.mock.method(globalThis,'fetch',async url=>{
  assert.equal(url.hostname,'weather.visualcrossing.com');
  assert.match(url.pathname,/\/timeline\/-24\.613,25\.915\//);
  assert.equal(url.searchParams.get('unitGroup'),'metric');
  assert.equal(url.searchParams.get('include'),'days');
  return fail?new Response(null,{status:503}):Response.json({days:[{datetime:day(4),conditions:'Thunderstorms',icon:'rain',precipprob:70,windgust:32}]});
 });
 await f.optIn({topics:['installation_weather']});
 const firstAt=offset(0);
 await Promise.all([runOwnerAttentionSweep(f.env,{now:firstAt}),refresh(f,firstAt)]);
 let items=byKind(await f.attention('',{at:firstAt}),'installation_weather');
 assert.equal(items.length,2);
 assert.equal(items.find(item=>item.title.startsWith('Site one')).authority,'forecast');
 assert.match(items.find(item=>item.title.startsWith('Site one')).detail,/Thunderstorms possible/);
 assert.equal(items.find(item=>item.title.startsWith('Older record')).authority,'unavailable');
 assert.equal(provider.mock.callCount(),1);
 fail=true;
 items=byKind(await refresh(f,offset(1)),'installation_weather');
 assert.equal(items.find(item=>item.title.startsWith('Site one')).authority,'unavailable');
 fail=false;
 items=byKind(await refresh(f,offset(4)),'installation_weather');
 assert.equal(items.find(item=>item.title.startsWith('Site one')).authority,'forecast');
 assert.equal(provider.mock.callCount(),3);
 assert.equal(byKind(await refresh(f,offset(5)),'installation_weather').some(item=>item.title.startsWith('Site one')),false);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM notification_outbox WHERE status='queued'").get().n,0);
});

test('briefing is daily and personalized, with recorded conflicts separate from missing facts',async t=>{
 const f=setup(t);
 f.report([job('Job A',{readiness:'blocked',startTime:'10:00',endTime:'11:00'}),
  job('Job B',{readiness:'ready',startTime:'10:45',endTime:'12:00'}),
  job('Job C',{scheduledDate:day(3)}),job('Job D',{scheduledDate:day(3)})]);
 await f.optIn({topics:['daily_briefing','job_readiness','schedule_conflict']});
 assert.equal(byKind(await refresh(f,offset(0,'02:00')),'daily_briefing').length,0);
 const snapshot=await refresh(f,offset(0));
 assert.equal(byKind(snapshot,'daily_briefing')[0].facts.counts.schedule_conflict,2);
 assert.deepEqual(byKind(snapshot,'schedule_conflict').map(i=>i.authority).sort(),['recorded_information','unavailable']);
 assert.equal(byKind(snapshot,'job_readiness').length,3);
 await refresh(f,offset(0,'12:00'));
 assert.equal(byKind(await refresh(f,offset(1)),'daily_briefing').length,1);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM notification_outbox WHERE dedupe_key LIKE 'owner-attention:briefing:%'").get().n,2);
});

test('draft requires current evidence and owner approval for an exact revision',async t=>{
 const f=setup(t);
 const invoiceId=f.invoice();
 await f.optIn({topics:['overdue_invoice']});
 const row=byKind(await refresh(f,f.now),'overdue_invoice')[0];
 assert.equal(row.drafts[0].approvedText,null);
 const approve=(patch={},actor=f.owner)=>f.attention('/'+row.id+'/approve-draft',{actor,method:'POST',body:{
  expectedRevision:row.revision,recordId:invoiceId,text:'Approved customer reminder',...patch}});
 assert.equal((await approve({}, {...f.owner,tenant_id:OTHER})).status,404);
 assert.equal((await approve({}, {...f.owner,role:'manager'})).status,403);
 const saved=await approve();
 assert.equal(saved.status,200);
 assert.equal((await approve()).status,409);
 assert.equal(byKind(await f.attention(),'overdue_invoice')[0].drafts[0].approvedText,'Approved customer reminder');
 f.sql.prepare("UPDATE finance_invoices SET total_minor=65000 WHERE id=?").run(invoiceId);
 assert.equal(byKind(await f.attention(),'overdue_invoice')[0].drafts.length,0);
 assert.equal((await approve({expectedRevision:saved.body.revision})).status,409);
 assert.equal(byKind(await refresh(f,f.now),'overdue_invoice')[0].drafts[0].approvedText,null);
});

test('shared weather quota counts reservations from other tenants without exposing their forecast data',async t=>{
 const f=setup(t),now=offset(0);
 f.env.THEBE_VISUAL_CROSSING_API_KEY='test-weather-key';
 f.env.APP_ENV='staging';
 const insert=f.sql.prepare("INSERT INTO notification_outbox(id,tenant_id,recipient_ref,channel,template_key,payload_json,status,dedupe_key,created_at) VALUES(?,?,?,'in_app','owner_attention_check_v1','{}','sent',?,?)");
 for(let i=0;i<20;i++)insert.run(randomUUID(),OTHER,OTHER,'owner-weather-quota:prior:'+i,now.toISOString());
 const provider=t.mock.method(globalThis,'fetch',async()=>{throw Error('quota must block fetch')});
 assert.deepEqual(await installationForecasts(f.env,TENANT,[job('Site',{site:{latitude:-24.613,longitude:25.915}})],day(0),now,true),{});
 assert.equal(provider.mock.callCount(),0);
});

test('scheduled owner sweep prepares private follow-up drafts once without sending or changing Finance',async t=>{
 const f=setup(t),invoiceId=f.invoice({total:100000,allocated:25000}),otherId=f.invoice({tenant:OTHER});
 const quoteId=randomUUID();
 f.sql.prepare("INSERT INTO quotation_commercial_documents(tenant_id,id,kind,status,revision,document_json,number,total_minor,updated_by,updated_at) VALUES(?,?,'quote','issued',1,'{}','QT-KIKI',10000,?,'2026-01-01 00:00:00')").run(TENANT,quoteId,f.owner.user_id);
 const saved=()=>f.sql.prepare("SELECT id,tenant_id,channel,payload_json FROM notification_outbox WHERE template_key='owner_attention_v1' ORDER BY dedupe_key").all()
  .map(row=>({...row,payload:JSON.parse(row.payload_json)}));
 assert.equal((await runOwnerAttentionSweep(f.env,{now:f.now})).checked,0);
 assert.equal(saved().length,0);
 await f.optIn({topics:['overdue_invoice','quote_followup']});
 await Promise.all([runOwnerAttentionSweep(f.env,{now:f.now}),runOwnerAttentionSweep(f.env,{now:f.now})]);
 const rows=saved();
 assert.equal(rows.length,2);
 for(const row of rows){
  assert.equal(row.tenant_id,TENANT);
  assert.equal(row.channel,'in_app');
  assert.equal(row.payload.executionAllowed,false);
  assert.deepEqual(row.payload.approvedDrafts,{});
  assert.equal(row.payload_json.includes(otherId),false);
 }
 const invoice=rows.find(row=>row.payload.kind==='overdue_invoice');
 const quote=rows.find(row=>row.payload.kind==='quote_followup');
 assert.deepEqual(invoice.payload.preparedDrafts.map(d=>d.recordId),[invoiceId]);
 assert.match(invoice.payload.preparedDrafts[0].text,/P750\.00/);
 assert.deepEqual(quote.payload.preparedDrafts.map(d=>d.recordId),[quoteId]);
 assert.match(quote.payload.preparedDrafts[0].text,/QT-KIKI/);
 const snapshot=await f.attention();
 assert.equal(byKind(snapshot,'overdue_invoice')[0].drafts[0].approvedText,null);
 assert.equal(byKind(snapshot,'overdue_invoice')[0].drafts[0].text,invoice.payload.preparedDrafts[0].text);
 assert.equal('preparedDrafts' in byKind(snapshot,'overdue_invoice')[0],false);
 await runOwnerAttentionSweep(f.env,{now:f.now});
 assert.deepEqual(saved(),rows);
 f.sql.prepare('UPDATE finance_invoices SET total_minor=65000 WHERE tenant_id=? AND id=?').run(TENANT,invoiceId);
 assert.deepEqual(byKind(await f.attention(),'overdue_invoice')[0].drafts,[]);
 await runOwnerAttentionSweep(f.env,{now:f.now});
 const updated=saved().find(row=>row.id===invoice.id);
 assert.match(updated.payload.preparedDrafts[0].text,/P400\.00/);
 assert.deepEqual(updated.payload.approvedDrafts,{});
 f.sql.prepare('UPDATE finance_invoices SET total_minor=25000 WHERE tenant_id=? AND id=?').run(TENANT,invoiceId);
 await runOwnerAttentionSweep(f.env,{now:f.now});
 const resolved=saved().find(row=>row.id===invoice.id);
 assert.equal(resolved.payload.state,'resolved');
 assert.deepEqual(resolved.payload.preparedDrafts,[]);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM notification_outbox WHERE channel<>'in_app' OR status='queued'").get().n,0);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM quotation_commercial_documents WHERE kind='invoice'").get().n,0);
});
