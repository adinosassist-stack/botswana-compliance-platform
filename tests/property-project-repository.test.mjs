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
