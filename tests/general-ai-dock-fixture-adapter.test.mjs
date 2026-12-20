import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHmac} from 'node:crypto';
import {createDockStagingD1,withDockStagingFixture,withExistingDockOwner} from '../scripts/run-dock-staging-fixture.mjs';
import {readFileSync} from 'node:fs';
import {createDockFixtureAdapter} from '../cloudflare/src/general-ai-dock-fixture-adapter.js';
const schema=readFileSync(new URL('../cloudflare/schema/dock-hosted-staging-auth-candidate.sql',import.meta.url),'utf8');
const databaseId='11111111-2222-4333-8444-555555555555';
function setup(){
  const sql=new DatabaseSync(':memory:');
  sql.exec(schema);
  sql.prepare("INSERT INTO dock_staging_identity VALUES(1,?,'dock-hosted-staging')").run(databaseId);
  const db={
    prepare(query){return {bind(...args){return {query,args,async first(){return sql.prepare(query).get(...args)}}}}},
    async batch(stmts){
      sql.exec('BEGIN');
      try{for(const s of stmts)sql.prepare(s.query).run(...s.args);sql.exec('COMMIT');return stmts.map(()=>({success:true}))}
      catch(e){sql.exec('ROLLBACK');throw e}
    }
  };
  const options={db,databaseId,qualifiedDatabaseId:databaseId,fixtureId:'dock-fixture-'+'a'.repeat(32),tokenHash:'b'.repeat(64),csrfToken:'c'.repeat(64)};
  return {sql,options};
}
test('isolated fixture is created once, expires within 10 minutes, cleans without deleting another fixture',async()=>{
  const {sql,options}=setup();
  const a=createDockFixtureAdapter(options),b=createDockFixtureAdapter({...options,fixtureId:'dock-fixture-'+'d'.repeat(32),tokenHash:'e'.repeat(64),csrfToken:'f'.repeat(64)});
  await a.assertAbsent();await a.create();await b.create();
  assert.equal(sql.prepare('SELECT count(*) AS n FROM sessions').get().n,2);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM sessions WHERE expires_at<=datetime(created_at,'+10 minutes')").get().n,2);
  await assert.rejects(a.create());
  await a.remove();await a.assertAbsent();
  assert.equal(sql.prepare('SELECT count(*) AS n FROM sessions').get().n,1);
  await b.remove();await b.assertAbsent();sql.close();
});
test('wrong identity, production database and non-synthetic IDs rejected',async()=>{
  const {sql,options}=setup();
  assert.throws(()=>createDockFixtureAdapter({...options,databaseId:'8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce',qualifiedDatabaseId:'8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce'}));
  assert.throws(()=>createDockFixtureAdapter({...options,fixtureId:'real-user'}));
  sql.exec("UPDATE dock_staging_identity SET database_id='wrong'");
  await assert.rejects(createDockFixtureAdapter(options).create(),/database_identity_unqualified/);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM users').get().n,0);sql.close();
});

test('staging fixture hashes its session and is removed when hosted acceptance fails',async()=>{
  const {sql,options}=setup();
  try{
    const verifiedDatabaseId='c63255cf-c589-4f6b-99c7-2d2e437566b5';
    sql.prepare('UPDATE dock_staging_identity SET database_id=?').run(verifiedDatabaseId);
    const sessionSecret='offline-synthetic-staging-secret-only';
    await assert.rejects(withDockStagingFixture({db:options.db,verifiedDatabaseId,sessionSecret},async fixture=>{
      const row=sql.prepare('SELECT token_hash,csrf_token FROM sessions WHERE user_id=?').get(fixture.userId);
      assert.equal(row.token_hash,createHmac('sha256',sessionSecret).update(fixture.sessionToken).digest('hex'));
      assert.equal(row.csrf_token,fixture.csrfToken);
      assert.equal(fixture.userId,'dock-fixture-'+fixture.suffix+'-user');
      throw new Error('hosted acceptance failed');
    }),/hosted acceptance failed/);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM sessions').get().n,0);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM tenants').get().n,0);
  }finally{
    sql.close();
  }
});

test('D1 transport pins the isolated endpoint and sends one batch per fixture mutation',async()=>{
  const {sql,options}=setup();
  const databaseId='c63255cf-c589-4f6b-99c7-2d2e437566b5';
  const mutations=[];
  try{
    sql.prepare('UPDATE dock_staging_identity SET database_id=?').run(databaseId);
    const db=createDockStagingD1(async(method,path,body)=>{
      assert.equal(method,'POST');
      assert.equal(path,'/accounts/ddd23cab31928a4bb3d4998df9b26d1d/d1/database/'+databaseId+'/query');
      if(body.batch){
        mutations.push(body.batch.length);
        return {result:await options.db.batch(body.batch.map(({sql,params})=>options.db.prepare(sql).bind(...params)))};
      }
      const row=await options.db.prepare(body.sql).bind(...body.params).first();
      return {result:[{success:true,results:row?[row]:[]}]};
    });
    await withDockStagingFixture({db,verifiedDatabaseId:databaseId,sessionSecret:'offline-staging-secret-32-characters'},async fixture=>{
      assert.ok(sql.prepare('SELECT 1 FROM sessions WHERE user_id=?').get(fixture.userId));
    });
    assert.deepEqual(mutations,[5,5]);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM sessions').get().n,0);
  }finally{
    sql.close();
  }
});


test("Dock D1 errors name the operation and safely omit Cloudflare request data",async()=>{
 const {client}=await import("../scripts/dock-provision-inert-resources.mjs");
 const api=client("fake credential",async()=>Response.json({
  success:false,errors:[{code:7500,message:"FOREIGN KEY constraint failed: private payload"}],
 },{status:400}));
 const db=createDockStagingD1(api);
 await assert.rejects(db.batch([db.prepare("INSERT INTO tenants(id,name) VALUES(?,?)")
  .bind("private identifier","private name")]),{
  message:"Dock staging D1 batch starting with insert tenants failed (HTTP 400; constraint; Cloudflare 7500; FOREIGN KEY CONSTRAINT FAILED)"
 });
});

test('individual fixture inserts clean up after a partial creation failure', async () => {
  const {sql, options} = setup();
  const verifiedDatabaseId = 'c63255cf-c589-4f6b-99c7-2d2e437566b5';
  const inserts = [];
  try {
    sql.prepare('UPDATE dock_staging_identity SET database_id=?').run(verifiedDatabaseId);
    const db = createDockStagingD1(async (_method, _path, body) => {
      if (body.batch) {
        assert.ok(body.batch.every(statement => statement.sql.startsWith('DELETE FROM ')));
        const statements = body.batch.map(statement => options.db.prepare(statement.sql).bind(...statement.params));
        return {result: await options.db.batch(statements)};
      }
      const statement = sql.prepare(body.sql);
      if (body.sql.startsWith('INSERT INTO ')) {
        inserts.push(body.sql.split(' ')[2].split('(')[0]);
        if (inserts.length === 3) throw new Error('simulated membership insert failure');
        return {result: [{success: true, meta: statement.run(...body.params)}]};
      }
      const row = statement.get(...body.params);
      return {result: [{success: true, results: row ? [row] : []}]};
    }, {qualifyInserts: true});
    await assert.rejects(withDockStagingFixture({
      db, verifiedDatabaseId, sessionSecret: 'offline-staging-secret-32-characters',
    }, async () => assert.fail('partially created fixture reached acceptance')),
    /simulated membership insert failure/);
    assert.deepEqual(inserts, ['tenants', 'users', 'memberships']);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM users').get().n, 0);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM tenants').get().n, 0);
  } finally {
    sql.close();
  }
});

test('reuse clears only its temporary Owner session when acceptance fails', async () => {
  const {sql} = setup();
  const verifiedDatabaseId = 'c63255cf-c589-4f6b-99c7-2d2e437566b5';
  try {
    sql.prepare('UPDATE dock_staging_identity SET database_id=?').run(verifiedDatabaseId);
    const db = {
      prepare(query) {
        return {bind(...params) {return {query, params, first: async () => sql.prepare(query).get(...params)};}};
      },
      async batch(statements) {
        return statements.map(({query, params}) => ({success: true, meta: sql.prepare(query).run(...params)}));
      },
    };
    const baseline = createDockFixtureAdapter({
      db, databaseId: verifiedDatabaseId, qualifiedDatabaseId: verifiedDatabaseId,
      fixtureId: 'dock-fixture-' + 'a'.repeat(32), tokenHash: 'b'.repeat(64), csrfToken: 'c'.repeat(64),
    });
    await baseline.create();
    sql.exec(`UPDATE sessions SET created_at=datetime('now','-20 minutes'),expires_at=datetime('now','-10 minutes');
      CREATE TABLE ai_monthly_budget(tenant_id TEXT);
      CREATE TABLE ai_budget_reservation(tenant_id TEXT);
      CREATE TABLE ai_usage_journal(tenant_id TEXT);`);
    await assert.rejects(withExistingDockOwner({
      db, verifiedDatabaseId, sessionSecret: 'offline-staging-secret-32-characters',
    }, async (fixture) => {
      assert.equal(fixture.tenantId, baseline.tenantId);
      assert.equal(fixture.suffix, 'a'.repeat(32));
      assert.equal(fixture.userId, 'dock-fixture-' + fixture.suffix + '-user');
      assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 2);
      throw new Error('acceptance stopped');
    }), /acceptance stopped/);
    assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 1);
    assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM tenants').get().n, 1);
    assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM app_state').get().n, 1);
  } finally {
    sql.close();
  }
});

test('timed voice fixture revokes rekeyed sessions and cleans only its own audit rows',async()=>{
  const {sql,options}=setup();
  sql.exec(readFileSync(new URL('../cloudflare/schema/dock-staging-voice-audit.sql',import.meta.url),'utf8'));
  const deadline=Date.now()+240_000;
  const a=createDockFixtureAdapter({...options,voiceDeadlineMs:deadline});
  const b=createDockFixtureAdapter({...options,fixtureId:'dock-fixture-'+'d'.repeat(32),tokenHash:'e'.repeat(64)});
  try{
    await a.assertAbsent();await a.create();await b.create();
    assert.equal(sql.prepare('SELECT unixepoch(expires_at) AS n FROM sessions WHERE tenant_id=?').get(a.tenantId).n,Math.floor(deadline/1000));
    sql.prepare('UPDATE sessions SET token_hash=? WHERE tenant_id=?').run('f'.repeat(64),a.tenantId);
    for(const f of [a,b]){
      sql.prepare("INSERT INTO audit_events(tenant_id,actor_user_id,event_type,entity_type,event_data) VALUES(?,?,'THEBE_LIVE_SESSION_STARTED','thebe_live_session','{}')").run(f.tenantId,f.userId);
    }
    await a.revoke();
    assert.equal(sql.prepare('SELECT count(*) AS n FROM sessions WHERE tenant_id=?').get(a.tenantId).n,0);
    await a.remove();await a.assertAbsent();
    assert.equal(sql.prepare('SELECT count(*) AS n FROM audit_events WHERE tenant_id=?').get(b.tenantId).n,1);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM sessions WHERE tenant_id=?').get(b.tenantId).n,1);
  }finally{sql.close();}
});
