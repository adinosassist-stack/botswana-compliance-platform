import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {proactiveFixture,TENANT,OTHER,EMP,BRANCH,date} from './helpers/owner-proactive-fixture.mjs';
import {runOwnerAttentionSweep} from '../cloudflare/src/owner-proactive-attention.js';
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
 f.env.THEBE_OPEN_METEO_API_KEY='test-weather-key';
 let fail=false;
 const provider=t.mock.method(globalThis,'fetch',async url=>{
  assert.equal(url.hostname,'customer-api.open-meteo.com');
  assert.equal(url.searchParams.get('latitude'),'-24.613');
  assert.equal(url.searchParams.get('longitude'),'25.915');
  assert.equal(url.searchParams.get('timezone'),'Africa/Gaborone');
  return fail?new Response(null,{status:503}):Response.json({daily:{time:[day(4)],weather_code:[95],
   precipitation_probability_max:[70],wind_gusts_10m_max:[32]}});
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
