import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createPropertyProjectRepository} from '../cloudflare/src/property-project-repository.js';
import {createPropertyProject} from '../cloudflare/src/property-project-service.js';
const sqlFile=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const auth={tenant_id:'a',user_id:'owner-a',role:'owner'};
const ref={quoteId:'q',revision:3,totalMinor:12345};
function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 sql.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE tenants(id TEXT PRIMARY KEY);
 CREATE TABLE memberships(tenant_id TEXT,user_id TEXT,role TEXT,status TEXT);
 CREATE TABLE deletion_requests(tenant_id TEXT,status TEXT);
 CREATE TABLE audit_events(id INTEGER PRIMARY KEY,tenant_id TEXT,actor_user_id TEXT,event_type TEXT,entity_type TEXT,entity_id TEXT,event_data TEXT,occurred_at TEXT,tenant_seq INTEGER,prev_hash TEXT,event_hash TEXT,integrity_version INTEGER,write_source TEXT,UNIQUE(tenant_id,tenant_seq));
 CREATE TABLE audit_chain_state(tenant_id TEXT PRIMARY KEY,last_event_id INTEGER,last_hash TEXT,event_count INTEGER,updated_at TEXT);
 CREATE TABLE audit_write_failures(id TEXT PRIMARY KEY,tenant_id TEXT,actor_user_id TEXT,event_type TEXT,error_message TEXT,event_data TEXT);
 INSERT INTO tenants VALUES('a'),('b');
 INSERT INTO memberships VALUES('a','owner-a','owner','active'),('b','owner-b','owner','active');`);
 sql.exec(sqlFile('../docs/sql/quotation-commercial-workflow-CANDIDATE.sql'));
 sql.exec(sqlFile('../docs/sql/property-projects-CANDIDATE.sql'));
 const insert=sql.prepare("INSERT INTO quotation_commercial_documents(tenant_id,id,kind,status,revision,document_json,total_minor,number,updated_by) VALUES(?,?,'quote','issued',3,'{}',12345,?,'owner')");
 insert.run('a','q','QT-1');insert.run('b','q','QT-1');insert.run('b','foreign','QT-2');
 const db={
  prepare(query){return {bind(...args){return {first:async()=>sql.prepare(query).get(...args)??null,all:async()=>({results:sql.prepare(query).all(...args)}),run:async()=>({success:true,meta:sql.prepare(query).run(...args)}),execute:()=>({success:true,meta:sql.prepare(query).run(...args)})}}}},
  async batch(statements){sql.exec('BEGIN');try{const results=statements.map(s=>s.execute());sql.exec('COMMIT');return results}catch(e){sql.exec('ROLLBACK');throw e}}
 };
 const env={DB:db,PROPERTY_PROJECTS_ENABLED:'true',QUOTATION_COMMERCIAL_ENABLED:'true',AUDIT_INTEGRITY_SECRET:'synthetic-test-key'};
 const repository=createPropertyProjectRepository(env,auth);
 const create=()=>createPropertyProject({auth,reference:ref,repository});
 const count=table=>sql.prepare('SELECT count(*) AS n FROM '+table).get().n;
 return {sql,env,repository,create,count};
}
test('durable acceptance and project are tenant-bound with one sealed event per mutation',async t=>{
 const f=fixture(t);
 await assert.rejects(f.create(),/accepted_quote_required/);
 await f.repository.recordAcceptance(ref,'evidence-1');
 const a=await f.create(),b=await f.create();assert.deepEqual(a,b);
 assert.equal(a.status,'planned');assert.equal(f.count('property_projects'),1);
 assert.equal(f.count('audit_events'),2);
 const events=f.sql.prepare('SELECT event_type,tenant_seq,prev_hash,event_hash FROM audit_events ORDER BY tenant_seq').all();
 assert.equal(events[0].event_type,'PROPERTY_QUOTE_ACCEPTANCE_RECORDED');
 assert.equal(events[1].event_type,'PROPERTY_PROJECT_CREATED');
 assert.equal(events[1].prev_hash,events[0].event_hash);
 assert.equal(f.sql.prepare('SELECT last_hash FROM audit_chain_state').get().last_hash,events[1].event_hash);
 assert.deepEqual(f.sql.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('foreign quote, stale revision and amount mismatch fail before persistence',async t=>{
 const f=fixture(t);
 await assert.rejects(f.repository.recordAcceptance({...ref,quoteId:'foreign'},'e1'),/quote_not_found/);
 await assert.rejects(f.repository.recordAcceptance({...ref,revision:2},'e1'),/quote_snapshot_conflict/);
 await assert.rejects(f.repository.recordAcceptance({...ref,totalMinor:1},'e1'),/quote_snapshot_conflict/);
 await assert.rejects(f.repository.readQuote('b','q'),/forbidden/);
 assert.equal(f.count('audit_events'),0);
});
test('same acceptance replay is idempotent; conflicting evidence is refused',async t=>{
 const f=fixture(t);
 await f.repository.recordAcceptance(ref,'e1');await f.repository.recordAcceptance(ref,'e1');
 await assert.rejects(f.repository.recordAcceptance(ref,'e2'),/acceptance_conflict/);
 assert.equal(f.count('audit_events'),1);
 assert.throws(()=>f.sql.exec("UPDATE property_proposal_decisions SET evidence_ref='e2'"),/immutable/);
});
test('simultaneous project creation produces one project and one creation event',async t=>{
 const f=fixture(t);await f.repository.recordAcceptance(ref,'e1');
 const results=await Promise.all([f.create(),f.create(),f.create()]);assert.ok(results.every(p=>p.id===results[0].id));
 assert.equal(f.count('property_projects'),1);assert.equal(f.count('audit_events'),2);
});
test('audit insertion failure rolls back the actual project write',async t=>{
 const f=fixture(t);await f.repository.recordAcceptance(ref,'e1');
 f.sql.exec("CREATE TRIGGER fail_project_audit BEFORE INSERT ON audit_events WHEN NEW.event_type='PROPERTY_PROJECT_CREATED' BEGIN SELECT RAISE(ABORT,'test failure'); END;");
 await assert.rejects(f.create(),/audit_write_failed/);
 assert.equal(f.count('property_projects'),0);assert.equal(f.count('audit_events'),1);
 assert.equal(f.count('audit_write_failures'),1);
});
test('revoked membership, deletion pending, missing flag or secret fail closed',async t=>{
 const f=fixture(t);await f.repository.recordAcceptance(ref,'e1');
 assert.throws(()=>createPropertyProjectRepository({...f.env,PROPERTY_PROJECTS_ENABLED:'false'},auth),/unavailable/);
 assert.throws(()=>createPropertyProjectRepository({...f.env,AUDIT_INTEGRITY_SECRET:''},auth),/unavailable/);
 assert.throws(()=>createPropertyProjectRepository(f.env,{...auth,role:'manager'}),/forbidden/);
 f.sql.exec("INSERT INTO deletion_requests VALUES('a','processing')");
 await assert.rejects(f.create(),/forbidden/);f.sql.exec('DELETE FROM deletion_requests');
 f.sql.exec("UPDATE memberships SET status='inactive' WHERE tenant_id='a'");
 await assert.rejects(f.create(),/forbidden/);assert.equal(f.count('property_projects'),0);
});
test('unique quote conversion and cross-tenant decision foreign keys are enforced',async t=>{
 const f=fixture(t);await f.repository.recordAcceptance(ref,'e1');await f.create();
 assert.throws(()=>f.sql.exec("INSERT INTO property_projects(tenant_id,id,quote_id,quote_revision,total_minor,created_by) VALUES('a','other','q',3,12345,'owner-a')"),/UNIQUE/);
 assert.throws(()=>f.sql.exec("INSERT INTO property_projects(tenant_id,id,quote_id,quote_revision,total_minor,created_by) VALUES('b','bad','q',3,12345,'owner-b')"),/FOREIGN KEY/);
 assert.throws(()=>f.sql.exec("UPDATE property_projects SET total_minor=1"),/immutable/);
});
test('individual deletion cannot permit a second conversion; tenant teardown cascades',async t=>{
 const f=fixture(t);await f.repository.recordAcceptance(ref,'e1');await f.create();
 assert.throws(()=>f.sql.exec("DELETE FROM property_projects WHERE tenant_id='a'"),/immutable/);
 assert.throws(()=>f.sql.exec("DELETE FROM property_proposal_decisions WHERE tenant_id='a'"),/immutable/);
 f.sql.exec("DELETE FROM tenants WHERE id='a'");
 assert.equal(f.count('property_projects'),0);assert.equal(f.count('property_proposal_decisions'),0);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM quotation_commercial_documents WHERE tenant_id='b'").get().n,2);
 assert.deepEqual(f.sql.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('owner pilot route checks identity, origin, CSRF, payload and serves canonical projects',async t=>{
 const {handlePropertyProjectRoute}=await import('../cloudflare/src/property-project-route.js');
 const f=fixture(t),env={...f.env,THEBE_PROPERTY_PREVIEW_TENANT_ID:'a'};
 const session={user:{id:'owner-a',tenantId:'a',role:'owner',onboardingComplete:true},csrfToken:'csrf'};
 const call=(path,method='GET',payload=null,opts={})=>handlePropertyProjectRoute({
  request:new Request('https://synthetic.invalid'+path,{method,headers:{cookie:'session=synthetic',origin:opts.origin??'https://synthetic.invalid','x-csrf-token':opts.csrf??'csrf','content-type':'application/json'},...(payload?{body:JSON.stringify(payload)}:{})}),
  env:opts.env??env,fetchSession:async()=>Response.json(opts.session??session)
 });
 const root='/api/property/projects';
 assert.equal((await call(root,'GET',null,{env:{...env,PROPERTY_PROJECTS_ENABLED:'false'}})).status,404);
 assert.equal((await call(root,'GET',null,{session:{...session,user:{...session.user,tenantId:'b'}}})).status,403);
 assert.equal((await call(root,'POST',ref,{origin:'https://other.invalid'})).status,403);
 assert.equal((await call(root,'POST',ref,{csrf:'bad'})).status,403);
 assert.equal((await call(root,'POST',{...ref,tenantId:'b'})).status,400);
 assert.equal((await call(root,'POST',ref)).status,409);
 assert.equal((await call(root+'/acceptance','POST',{...ref,evidenceRef:'e1'})).status,200);
 assert.equal((await call(root,'POST',ref)).status,200);
 const list=await (await call(root)).json();assert.equal(list.items.length,1);assert.equal(list.nextCursor,null);
 assert.equal(list.items[0].quote_id,'q');assert.equal(f.count('audit_events'),2);
 assert.equal((await call(root+'?after='+list.items[0].id)).status,200);
});
test('tampering with issued snapshot after decision prevents project creation',async t=>{
 const f=fixture(t);await f.repository.recordAcceptance(ref,'e1');
 // Deliberately bypass the canonical immutable-quote trigger in this synthetic fixture.
 f.sql.exec("DROP TRIGGER quotation_issued_immutable; UPDATE quotation_commercial_documents SET document_json='{\"changed\":true}' WHERE tenant_id='a' AND id='q'");
 await assert.rejects(f.create(),/quote_snapshot_conflict/);
 assert.equal(f.count('property_projects'),0);assert.equal(f.count('audit_events'),1);
});
test('production edge dispatches only the default-off Property pilot adapter using core session',()=>{
 const entry=sqlFile('../cloudflare/src/production-entry.js');
 assert.match(entry,/import \{handlePropertyProjectRoute\} from "\.\/property-project-route\.js"/);
 assert.match(entry,/handlePropertyProjectRoute\(\{request,logicalPath:logicalRequestPath\(request\),env,fetchSession:inner=>worker\.fetch\(inner,env,ctx\)\}\)/);
 assert.match(entry,/if\(propertyProject\)return propertyProject/);
});

const tasks=[{id:'prep',title:'Prepare site',start:'2027-01-04',end:'2027-01-05',dependencies:[]},{id:'build',title:'Build',start:'2027-01-06',end:'2027-01-12',dependencies:['prep']}];
async function saved(f){await f.repository.recordAcceptance(ref,'e1');return f.create();}
test('schedule revisions are durable, immutable, idempotent and exact-revision constrained',async t=>{
 const f=fixture(t),p=await saved(f);
 assert.equal((await f.repository.readSchedule(p.id)).schedule.revision,0);
 const request={revision:0,projectRevision:1,tasks};
 const a=await f.repository.saveSchedule(p.id,request),b=await f.repository.saveSchedule(p.id,request);
 assert.deepEqual(a,b);assert.deepEqual(a.tasks,tasks);assert.equal(a.revision,1);
 assert.equal(f.count('property_project_schedule_revisions'),1);assert.equal(f.count('audit_events'),3);
 await assert.rejects(f.repository.saveSchedule(p.id,{...request,tasks:[{...tasks[0],title:'changed'}]}),/schedule_revision_conflict/);
 const c=await f.repository.saveSchedule(p.id,{revision:1,projectRevision:1,tasks:[tasks[0]]});assert.equal(c.revision,2);
 assert.equal((await f.repository.readSchedule(p.id)).schedule.tasks.length,1);
 assert.throws(()=>f.sql.exec('UPDATE property_project_schedule_revisions SET tasks_json=\'[]\''),/immutable/);
 assert.equal(f.count('audit_events'),4);
});
test('schedule rejects unknown dependencies, stale project revision, foreign project and concurrent divergent writes',async t=>{
 const f=fixture(t),p=await saved(f);
 await assert.rejects(f.repository.saveSchedule(p.id,{revision:0,projectRevision:1,tasks:[{...tasks[0],dependencies:['missing']}]}),/invalid_schedule/);
 await assert.rejects(f.repository.saveSchedule(p.id,{revision:0,projectRevision:2,tasks}),/project_revision_conflict/);
 const other=createPropertyProjectRepository(f.env,{tenant_id:'b',user_id:'owner-b',role:'owner'});
 await assert.rejects(other.readSchedule(p.id),/project_not_found/);
 const results=await Promise.allSettled([f.repository.saveSchedule(p.id,{revision:0,projectRevision:1,tasks}),f.repository.saveSchedule(p.id,{revision:0,projectRevision:1,tasks:[tasks[0]]})]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(f.count('property_project_schedule_revisions'),1);assert.equal(f.count('audit_events'),3);
});
test('owner status transitions preserve revision and block unqualified completion',async t=>{
 const f=fixture(t),p=await saved(f);
 await assert.rejects(f.repository.transitionProject(p.id,{revision:1,status:'closed',reason:'Finish'}),/invalid_project_transition/);
 const active=await f.repository.transitionProject(p.id,{revision:1,status:'active',reason:'Site ready'});assert.equal(active.revision,2);
 await assert.rejects(f.repository.transitionProject(p.id,{revision:1,status:'on_hold',reason:'Old request'}),/project_revision_conflict/);
 const paused=await f.repository.transitionProject(p.id,{revision:2,status:'on_hold',reason:'Weather'});assert.equal(paused.status,'on_hold');
 assert.equal((await f.repository.listProjects()).items[0].revision,3);assert.equal(f.count('audit_events'),4);
});
test('site diary append is tenant scoped, replay safe, private and restricted to active or on-hold projects',async t=>{
 const f=fixture(t),p=await saved(f);
 const entry={entryId:'entry-1',projectRevision:1,date:'2027-01-04',progress:20,notes:'Foundation prepared'};
 await assert.rejects(f.repository.addDiary(p.id,entry),/project_revision_conflict/);
 await f.repository.transitionProject(p.id,{revision:1,status:'active',reason:'Site ready'});
 const input={...entry,projectRevision:2};
 const a=await f.repository.addDiary(p.id,input),b=await f.repository.addDiary(p.id,input);assert.deepEqual(a,b);
 await assert.rejects(f.repository.addDiary(p.id,{...input,notes:'Changed'}),/diary_conflict/);
 await assert.rejects(f.repository.addDiary(p.id,{...input,entryId:'invalid',date:'2027-02-30'}),/invalid_diary/);
 const list=await f.repository.listDiary(p.id);assert.equal(list.items.length,1);assert.equal(list.items[0].notes,input.notes);
 const other=createPropertyProjectRepository(f.env,{tenant_id:'b',user_id:'owner-b',role:'owner'});
 await assert.rejects(other.listDiary(p.id),/project_not_found/);
 const log=f.sql.prepare("SELECT event_data FROM audit_events WHERE event_type='PROPERTY_SITE_DIARY_ADDED'").get();assert.ok(!log.event_data.includes(input.notes));assert.equal(f.count('audit_events'),4);
});
test('audit failure rolls back the schedule revision, diary append and status change',async t=>{
 const f=fixture(t),p=await saved(f);
 await f.repository.transitionProject(p.id,{revision:1,status:'active',reason:'Site ready'});
 f.sql.exec("CREATE TRIGGER fail_ops_audit BEFORE INSERT ON audit_events WHEN NEW.event_type IN ('PROPERTY_SCHEDULE_SAVED','PROPERTY_SITE_DIARY_ADDED','PROPERTY_PROJECT_STATUS_CHANGED') BEGIN SELECT RAISE(ABORT,'test audit failure'); END");
 await assert.rejects(f.repository.saveSchedule(p.id,{revision:0,projectRevision:2,tasks}),/audit_write_failed/);
 await assert.rejects(f.repository.addDiary(p.id,{entryId:'e1',projectRevision:2,date:'2027-01-04',progress:10,notes:'Progress'}),/audit_write_failed/);
 await assert.rejects(f.repository.transitionProject(p.id,{revision:2,status:'on_hold',reason:'Hold'}),/audit_write_failed/);
 assert.equal(f.count('property_project_schedule_revisions'),0);assert.equal(f.count('property_project_diary_entries'),0);assert.equal((await f.repository.listProjects()).items[0].status,'active');assert.equal(f.count('audit_events'),3);
});
test('operation routes use the same owner/CSRF gate and exact payloads',async t=>{
 const {handlePropertyProjectRoute}=await import('../cloudflare/src/property-project-route.js');
 const f=fixture(t),p=await saved(f),env={...f.env,THEBE_PROPERTY_PREVIEW_TENANT_ID:'a'};
 const session={user:{id:'owner-a',tenantId:'a',role:'owner',onboardingComplete:true},csrfToken:'csrf'};
 const call=(suffix,method='GET',payload=null,csrf='csrf')=>handlePropertyProjectRoute({request:new Request('https://synthetic.invalid/api/property/projects/'+p.id+'/'+suffix,{method,headers:{cookie:'s=1',origin:'https://synthetic.invalid','x-csrf-token':csrf,'content-type':'application/json'},...(payload?{body:JSON.stringify(payload)}:{})}),env,fetchSession:async()=>Response.json(session)});
 assert.equal((await call('schedule','POST',{revision:0,projectRevision:1,tasks},'wrong')).status,403);
 assert.equal((await call('schedule','POST',{revision:0,projectRevision:1,tasks,tenantId:'b'})).status,400);
 assert.equal((await call('schedule','POST',{revision:0,projectRevision:1,tasks})).status,200);
 assert.equal((await (await call('schedule')).json()).schedule.revision,1);
 assert.equal((await call('status','POST',{revision:1,status:'active',reason:'Start'})).status,200);
 assert.equal((await call('diary','POST',{entryId:'d1',projectRevision:2,date:'2027-01-04',progress:10,notes:'Progress'})).status,200);
 assert.equal((await (await call('diary')).json()).items[0].id,'d1');
 assert.equal((await call('status')).status,405);
});
test('project operational history cannot be deleted independently and cascades only on tenant teardown',async t=>{
 const f=fixture(t),p=await saved(f);
 await f.repository.saveSchedule(p.id,{revision:0,projectRevision:1,tasks});
 await f.repository.transitionProject(p.id,{revision:1,status:'active',reason:'Start'});
 await f.repository.addDiary(p.id,{entryId:'d1',projectRevision:2,date:'2027-01-04',progress:10,notes:'Progress'});
 assert.throws(()=>f.sql.exec('DELETE FROM property_project_schedule_revisions'),/immutable/);
 assert.throws(()=>f.sql.exec('DELETE FROM property_project_diary_entries'),/immutable/);
 f.sql.exec("DELETE FROM tenants WHERE id='a'");
 assert.equal(f.count('property_project_diary_entries'),0);assert.equal(f.count('property_project_schedule_revisions'),0);
 assert.deepEqual(f.sql.prepare('PRAGMA foreign_key_check').all(),[]);
});

const estimateInput={name:'House renovation',scope:'Tile kitchen',exclusions:'Electrical work',assumptions:'Client provides access',lines:[{kind:'labour',description:'Install tiles',unit:'m2',quantityMilli:2000,rateMinor:1000}],discountMinor:0,taxRateBasisPoints:1400};
function addMatchingQuote(f,{id='match',tenant='a',status='issued',total=2280,description='Install tiles',quantity='2',unit='m2'}={}){
 const document={quoteNumber:'QT-'+id,issueDate:'2027-01-01',customerName:'Synthetic customer',customerPhone:'70000000',location:'Test location',discount:'0.00',items:[{description,quantity,unitPrice:'10.00',unit}],taxRate:'14.00',copy:{},termsText:'Synthetic terms'};
 f.sql.prepare("INSERT INTO quotation_commercial_documents(tenant_id,id,kind,status,revision,document_json,total_minor,number,updated_by) VALUES(?,?,'quote',?,3,?,?,?,'owner')").run(tenant,id,status,JSON.stringify(document),total,status==='issued'?'QT-'+id:null);
}
test('estimate revisions calculate exact BWP amounts and retain immutable history',async t=>{
 const f=fixture(t),a=await f.repository.saveEstimate('est-1',0,estimateInput);
 assert.equal(a.totalMinor,2280);assert.equal(a.taxMinor,280);assert.equal(a.revision,1);
 assert.deepEqual(await f.repository.saveEstimate('est-1',0,estimateInput),a);assert.equal(f.count('audit_events'),1);
 const b=await f.repository.saveEstimate('est-1',1,{...estimateInput,discountMinor:100});assert.equal(b.totalMinor,2166);
 assert.deepEqual(await f.repository.readEstimate('est-1',1),a);assert.equal((await f.repository.readEstimate('est-1')).revision,2);
 assert.equal((await f.repository.listEstimates()).items.length,1);assert.equal((await f.repository.listEstimates()).items[0].revision,2);
 assert.throws(()=>f.sql.exec("UPDATE property_estimate_revisions SET total_minor=0"),/immutable/);
 assert.equal(f.count('audit_events'),2);
});
test('estimates reject stale competing revisions, malformed values and cross-tenant access',async t=>{
 const f=fixture(t);await f.repository.saveEstimate('est-1',0,estimateInput);
 await assert.rejects(f.repository.saveEstimate('est-1',0,{...estimateInput,name:'Different'}),/estimate_revision_conflict/);
 await assert.rejects(f.repository.saveEstimate('est-1',1,{...estimateInput,totalMinor:1}),/invalid_estimate/);
 await assert.rejects(f.repository.saveEstimate('est-1',1,{...estimateInput,discountMinor:9999}),/invalid_estimate/);
 const results=await Promise.allSettled([f.repository.saveEstimate('est-1',1,{...estimateInput,name:'First'}),f.repository.saveEstimate('est-1',1,{...estimateInput,name:'Second'})]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(f.count('property_estimate_revisions'),2);
 const other=createPropertyProjectRepository(f.env,{tenant_id:'b',user_id:'owner-b',role:'owner'});
 await assert.rejects(other.readEstimate('est-1'),/estimate_not_found/);assert.equal((await other.listEstimates()).items.length,0);
});
test('only exact current estimate and issued canonical quotation lines and totals may link',async t=>{
 const f=fixture(t);await f.repository.saveEstimate('est-1',0,estimateInput);addMatchingQuote(f);
 const input={revision:1,quoteId:'match',quoteRevision:3,totalMinor:2280};
 const linked=await f.repository.linkEstimate('est-1',input);assert.equal(linked.status,'linked_not_accepted');
 assert.deepEqual(await f.repository.linkEstimate('est-1',input),linked);
 assert.equal(f.count('property_estimate_quote_links'),1);assert.equal(f.count('property_proposal_decisions'),0);assert.equal(f.count('property_projects'),0);
 await f.repository.saveEstimate('est-2',0,estimateInput);
 await assert.rejects(f.repository.linkEstimate('est-2',input),/estimate_link_conflict/);
 addMatchingQuote(f,{id:'wrong',description:'Different'});await assert.rejects(f.repository.linkEstimate('est-2',{...input,quoteId:'wrong'}),/estimate_quote_mismatch/);
 addMatchingQuote(f,{id:'draft',status:'draft'});await assert.rejects(f.repository.linkEstimate('est-2',{...input,quoteId:'draft'}),/issued_quote_required/);
 addMatchingQuote(f,{id:'foreign-match',tenant:'b'});await assert.rejects(f.repository.linkEstimate('est-2',{...input,quoteId:'foreign-match'}),/quote_not_found/);
 await f.repository.saveEstimate('est-2',1,estimateInput);await assert.rejects(f.repository.linkEstimate('est-2',input),/estimate_revision_conflict/);
 assert.equal(f.count('property_estimate_quote_links'),1);
});
test('estimate calculation preserves fractional quantities but does not falsely link an unrepresentable quote',async t=>{
 const f=fixture(t),a=await f.repository.saveEstimate('fractional',0,{...estimateInput,lines:[{...estimateInput.lines[0],quantityMilli:1500}],taxRateBasisPoints:0});
 assert.equal(a.totalMinor,1500);addMatchingQuote(f,{id:'fraction',total:1500,quantity:'1'});
 await assert.rejects(f.repository.linkEstimate('fractional',{revision:1,quoteId:'fraction',quoteRevision:3,totalMinor:1500}),/estimate_quote_mismatch/);
});
test('sealed audit failure aborts estimate revision and exact quotation link',async t=>{
 const f=fixture(t);await f.repository.saveEstimate('est-1',0,estimateInput);addMatchingQuote(f);
 f.sql.exec("CREATE TRIGGER fail_estimate_audit BEFORE INSERT ON audit_events WHEN NEW.event_type IN ('PROPERTY_ESTIMATE_REVISION_SAVED','PROPERTY_ESTIMATE_QUOTE_LINKED') BEGIN SELECT RAISE(ABORT,'test audit failure'); END");
 await assert.rejects(f.repository.saveEstimate('est-1',1,estimateInput),/audit_write_failed/);
 await assert.rejects(f.repository.linkEstimate('est-1',{revision:1,quoteId:'match',quoteRevision:3,totalMinor:2280}),/audit_write_failed/);
 assert.equal(f.count('property_estimate_revisions'),1);assert.equal(f.count('property_estimate_quote_links'),0);assert.equal(f.count('audit_events'),1);
});
test('estimate route is scoped and requires CSRF on save; historical revisions remain available',async t=>{
 const {handlePropertyProjectRoute}=await import('../cloudflare/src/property-project-route.js');
 const f=fixture(t),env={...f.env,THEBE_PROPERTY_PREVIEW_TENANT_ID:'a'};
 const session={user:{id:'owner-a',tenantId:'a',role:'owner',onboardingComplete:true},csrfToken:'csrf'};
 const call=(suffix='',method='GET',payload=null,csrf='csrf')=>handlePropertyProjectRoute({request:new Request('https://synthetic.invalid/api/property/estimates'+suffix,{method,headers:{cookie:'s=1',origin:'https://synthetic.invalid','x-csrf-token':csrf,'content-type':'application/json'},...(payload?{body:JSON.stringify(payload)}:{})}),env,fetchSession:async()=>Response.json(session)});
 assert.equal((await call('/est-1','POST',{revision:0,content:estimateInput},'bad')).status,403);
 assert.equal((await call('/est-1','POST',{revision:0,content:estimateInput})).status,200);
 assert.equal((await call('/est-1','POST',{revision:1,content:estimateInput})).status,200);
 assert.equal((await (await call('/est-1?revision=1')).json()).estimate.revision,1);
 assert.equal((await (await call()).json()).items[0].revision,2);
 assert.equal((await call('/est-1?revision=0')).status,400);
});

test('edge tunnel and shadow transport retain historical revision and pagination query',async t=>{
 const {handlePropertyProjectRoute}=await import('../cloudflare/src/property-project-route.js');
 const f=fixture(t),env={...f.env,THEBE_PROPERTY_PREVIEW_TENANT_ID:'a'};
 await f.repository.saveEstimate('est-1',0,estimateInput);await f.repository.saveEstimate('est-1',1,{...estimateInput,name:'New revision'});
 await f.repository.saveEstimate('est-2',0,estimateInput);
 const session={user:{id:'owner-a',tenantId:'a',role:'owner',onboardingComplete:true},csrfToken:'csrf'};
 const call=(url,logicalPath)=>handlePropertyProjectRoute({request:new Request(url,{headers:{cookie:'s=1'}}),logicalPath,env,fetchSession:async()=>Response.json(session)});
 const tunnel=(path,query)=>call('https://synthetic.invalid/?'+new URLSearchParams({__thebe_api_path:path,__thebe_api_query:query}),path);
 const path='/api/property/estimates/est-1';
 assert.equal((await (await tunnel(path,'revision=1')).json()).estimate.name,estimateInput.name);
 assert.equal((await (await call('https://synthetic.invalid/__thebe_api/property/estimates/est-1?revision=1',path)).json()).estimate.revision,1);
 assert.equal((await tunnel(path,'revision=0')).status,400);
 assert.deepEqual((await (await tunnel('/api/property/estimates','after=est-1')).json()).items.map(i=>i.estimate_id),['est-2']);
});
