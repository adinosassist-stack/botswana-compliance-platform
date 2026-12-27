import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {vendorDockFixture, verifyVendorBindings} from '../scripts/vendor-dock-fixture.mjs';
import {runDockVoiceWindow} from '../scripts/run-dock-voice-window.mjs';
import {DATABASE, DATABASE_NAME} from '../scripts/apply-vendor-pop-staging-schema.mjs';
import {buildDockQaManifest} from '../scripts/phase0-qa-manifest.mjs';

function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const schema = readFileSync('cloudflare/schema.sql', 'utf8');
  for (const table of ['tenants','users','memberships','operating_locations']) {
    const start = schema.indexOf('CREATE TABLE IF NOT EXISTS ' + table + '(');
    assert.ok(start >= 0);
    db.exec(schema.slice(start, schema.indexOf(';', start) + 1));
  }
  db.exec(readFileSync('db/drafts/vendor-retail-phase0.sql', 'utf8'));
  db.exec("INSERT INTO tenants(id,name) VALUES('existing','Existing')");
  const calls = [];
  const prefix = 'dock-fixture-' + 'a'.repeat(32);
  const auth = {
    tenantId: prefix + '-tenant', userId: prefix + '-user',
    assertAbsent: async () => calls.push('absent'),
    create: async () => calls.push('create'),
    revoke: async () => calls.push('revoke'),
    remove: async () => calls.push('remove'),
  };
  async function api(method, path, body) {
    assert.ok(path.endsWith('/' + DATABASE + (method === 'GET' ? '' : '/query')));
    if (method === 'GET') return {result: {uuid:DATABASE, name:DATABASE_NAME}};
    return {result:body.batch.map(({sql, params}) => {
      const stmt = db.prepare(sql);
      if (sql.startsWith('SELECT')) return {success:true, results:stmt.all(...params)};
      return {success:true, meta:stmt.run(...params)};
    })};
  }
  return {db, fixture:vendorDockFixture(auth, api), calls};
}

test('a failed activation revokes the session, restores Workers and clears both locations', async t => {
  const {db,fixture,calls} = setup(t);
  await assert.rejects(runDockVoiceWindow({
    fixture, deadline:Date.now()+270000, wait:async()=>{},
    activate:async()=>{
      assert.equal(db.prepare('SELECT count(*) n FROM vendor_retail_products').get().n, 2);
      throw Error('activation stopped');
    },
    restore:async()=>calls.push('restore'),
    verifyRestored:async()=>calls.push('verified'),
  }), /activation stopped/);
  assert.deepEqual(calls,['absent','create','revoke','restore','remove','absent','verified']);
  assert.deepEqual(db.prepare('SELECT id FROM tenants').all().map(row=>row.id),['existing']);
});

test('a preexisting tenant blocks fixture creation', async t => {
  const {db,fixture,calls} = setup(t);
  db.prepare("INSERT INTO tenants(id,name) VALUES(?,'Existing')").run(fixture.tenantId);
  await assert.rejects(fixture.assertAbsent(), /occupied/);
  assert.deepEqual(calls,['absent']);
});

test('Vendor manifest requires both pins and keeps provider calls disabled', () => {
  const inputs = {
    repository:'adinosassist-stack/botswana-compliance-platform', githubRef:'refs/heads/main',
    githubSha:'f'.repeat(40), expectedMainSha:'f'.repeat(40),
    mode:'rehearse-vendor', authorization:'REHEARSE_PRIVATE_VENDOR_STAGING_ONLY',
    workspacePin:'505956c3-5bb1-4094-9031-b8f716774601',
    backendPin:'ddb3ecaa-6eeb-408c-8a6d-2f3d0fa36a9c',
  };
  const manifest = buildDockQaManifest(inputs);
  assert.equal(manifest.providerCallsExpected,false);
  assert.equal(manifest.fixtureCleanupRequired,true);
  assert.equal(manifest.maximumWindowMinutes,5);
  assert.throws(()=>buildDockQaManifest({...inputs,backendPin:''}));
  assert.throws(()=>buildDockQaManifest({...inputs,enablePrivateVoice:true}));
});

test('uploaded bindings must keep the Vendor database on the private backend', () => {
  const auth = {type:'d1', name:'DB', id:'c63255cf-c589-4f6b-99c7-2d2e437566b5'};
  const pop = {type:'d1', name:'VENDOR_DB', id:DATABASE};
  const service = {type:'service', name:'STAGING_AI', service:'bw-dock-private-ai-staging'};
  verifyVendorBindings('backend', [auth, pop]);
  verifyVendorBindings('workspace', [auth, service]);
  assert.throws(()=>verifyVendorBindings('workspace', [auth, service, pop]));
  assert.throws(()=>verifyVendorBindings('backend', [auth, {...pop,id:auth.id}]));
});

test('native orchestration cleans both stores while the control Worker is still reachable', async t => {
  const {db,fixture,calls}=setup(t);
  const {runNativeDockVoiceWindow}=await import('../scripts/run-dock-voice-window.mjs');
  let now=Date.now();
  await runNativeDockVoiceWindow({
    deadline:now+270000,now:()=>now,wait:async ms=>{now+=ms},
    control:action=>fixture[{absent:'assertAbsent',create:'create',revoke:'revoke',cleanup:'remove'}[action]](),
    activate:async()=>calls.push('activate'),verifyActive:async()=>calls.push('active'),
    restore:async()=>calls.push('restore'),verifyRestored:async()=>calls.push('verified'),
    report:()=>assert.equal(db.prepare('SELECT count(*) n FROM vendor_retail_products').get().n,2)
  });
  assert.deepEqual(calls,['activate','active','absent','create','revoke','remove','absent','restore','verified']);
  assert.deepEqual(db.prepare('SELECT id FROM tenants').all().map(row=>row.id),['existing']);
});
