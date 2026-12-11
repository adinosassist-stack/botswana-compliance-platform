import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {mutateNativeDockReuse,handleNativeDockReuse,NATIVE_REUSE_PATH} from '../cloudflare/src/general-ai-dock-native-reuse.js';

const origin='https://dock-staging.thebedesk.com';
const dbid='c63255cf-c589-4f6b-99c7-2d2e437566b5';
function setup() {
  const sql=new DatabaseSync(':memory:');
  for(const path of ['cloudflare/schema/dock-hosted-staging-auth-candidate.sql','docs/audits/ai-budget-reservation-private-staging.sql','docs/audits/ai-usage-journal-private-staging.sql']) {
    sql.exec(readFileSync(new URL('../'+path,import.meta.url),'utf8'));
  }
  sql.prepare("INSERT INTO dock_staging_identity VALUES(1,?,'dock-hosted-staging')").run(dbid);
  function owner(suffix) {
    const base='dock-fixture-'+suffix.repeat(32),tenant=base+'-tenant',user=base+'-user';
    sql.prepare('INSERT INTO tenants VALUES(?,?)').run(tenant,'Synthetic');
    sql.prepare('INSERT INTO users(id,email,display_name) VALUES(?,?,?)').run(user,base+'@dock.invalid','Synthetic');
    sql.prepare("INSERT INTO memberships VALUES(?,?,'owner','active')").run(tenant,user);
    sql.prepare("INSERT INTO app_state(tenant_id,version,state_json) VALUES(?,1,'{}')").run(tenant);
    return {tenant,user};
  }
  const a=owner('a'),b=owner('b');
  const DB={
    prepare(query){return {bind(...params){return {query,params,first:async()=>sql.prepare(query).get(...params)}}}},
    async batch(stmts){sql.exec('BEGIN');try {
      const result=stmts.map(s=>({success:true,meta:sql.prepare(s.query).run(...s.params)}));
      sql.exec('COMMIT');return result;
    }catch(e){sql.exec('ROLLBACK');throw e;}}
  };
  const env={DB,APP_ENV:'staging',DOCK_NATIVE_REUSE_ENABLED:'true',DOCK_STAGING_WORKSPACE_ORIGIN:origin,
    DOCK_STAGING_PROVIDER:'workers-ai',DOCK_RESEARCH_FIXTURE_TENANT_ID:a.tenant,DOCK_RESEARCH_FIXTURE_USER_ID:a.user,
    DOCK_NATIVE_REUSE_RUN_ID:'d'.repeat(32),DOCK_NATIVE_REUSE_SESSION_HASH:'e'.repeat(64),
    DOCK_NATIVE_REUSE_CSRF:'f'.repeat(64),DOCK_NATIVE_REUSE_CONTROL:'1'.repeat(64),
    DOCK_NATIVE_REUSE_DEADLINE:String(Date.now()+600000),
    DOCK_STAGING_ACCESS_TEAM_ORIGIN:'https://test.cloudflareaccess.com',DOCK_STAGING_ACCESS_AUD:'a'.repeat(64)};
  return {sql,env,a,b};
}
test('native D1 creates exactly one session and capped budget and cleans only its exact synthetic Owner',async()=>{
  const {sql,env,a,b}=setup();
  try {
    sql.prepare("INSERT INTO ai_monthly_budget(tenant_id,period,limit_micro_usd) VALUES(?,'2026-12',50)").run(b.tenant);
    await mutateNativeDockReuse(env,'create');
    const s=sql.prepare('SELECT * FROM sessions').get();
    assert.equal(s.tenant_id,a.tenant);assert.equal(s.user_id,a.user);
    assert.equal(s.public_id,'dock-reuse-'+'d'.repeat(32));
    assert.equal(s.token_hash,env.DOCK_NATIVE_REUSE_SESSION_HASH);
    assert.equal(s.csrf_token,env.DOCK_NATIVE_REUSE_CSRF);
    assert.equal(sql.prepare('SELECT limit_micro_usd FROM ai_monthly_budget WHERE tenant_id=?').get(a.tenant).limit_micro_usd,300000);
    await assert.rejects(mutateNativeDockReuse(env,'create'),/create_unverified/);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM sessions').get().n,1);
    await mutateNativeDockReuse(env,'cleanup');
    await mutateNativeDockReuse(env,'cleanup');
    assert.equal(sql.prepare('SELECT count(*) AS n FROM sessions').get().n,0);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM ai_monthly_budget WHERE tenant_id=?').get(a.tenant).n,0);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM ai_monthly_budget WHERE tenant_id=?').get(b.tenant).n,1);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM app_state').get().n,2);
    assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
  } finally {sql.close();}
});
test('wrong database, disabled route, foreign user, expired control and existing accounting deny writes',async()=>{
  const {sql,env,a,b}=setup();
  try {
    await assert.rejects(mutateNativeDockReuse({...env,APP_ENV:'production'},'create'),/scope/);
    await assert.rejects(mutateNativeDockReuse({...env,DOCK_NATIVE_REUSE_ENABLED:'false'},'create'),/scope/);
    await assert.rejects(mutateNativeDockReuse({...env,DOCK_RESEARCH_FIXTURE_USER_ID:b.user},'create'),/scope/);
    await assert.rejects(mutateNativeDockReuse({...env,DOCK_NATIVE_REUSE_DEADLINE:'1'},'create'),/expired/);
    sql.exec("UPDATE dock_staging_identity SET database_id='wrong'");
    await assert.rejects(mutateNativeDockReuse(env,'create'),/identity/);
    sql.prepare('UPDATE dock_staging_identity SET database_id=?').run(dbid);
    sql.prepare("INSERT INTO ai_monthly_budget(tenant_id,period,limit_micro_usd) VALUES(?,'2026-12',10)").run(a.tenant);
    await assert.rejects(mutateNativeDockReuse(env,'create'),/create_unverified/);
    await assert.rejects(mutateNativeDockReuse(env,'cleanup'),/accounting_cleanup_unverified/);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM sessions').get().n,0);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM ai_monthly_budget').get().n,1);
  } finally {sql.close();}
});
test('native batch rolls back a session when budget creation fails',async()=>{
  const {sql,env}=setup();
  try {
    sql.exec("CREATE TRIGGER reject_budget BEFORE INSERT ON ai_monthly_budget BEGIN SELECT RAISE(ABORT,'test_failure'); END;");
    await assert.rejects(mutateNativeDockReuse(env,'create'),/test_failure/);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM sessions').get().n,0);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM ai_monthly_budget').get().n,0);
  } finally {sql.close();}
});
test('HTTP control requires a correct run secret, exact origin and verified Cloudflare Access JWT',async()=>{
  const {sql,env}=setup();
  try {
    const request=(headers={})=>new Request(origin+NATIVE_REUSE_PATH,{method:'POST',headers:{origin,'x-dock-rehearsal-action':'create','x-dock-rehearsal-control':env.DOCK_NATIVE_REUSE_CONTROL,...headers}});
    for(const r of [request(),request({'x-dock-rehearsal-control':'2'.repeat(64)}),request({origin:'https://foreign.invalid'})]) {
      assert.equal((await handleNativeDockReuse(r,env)).status,404);
    }
    assert.equal((await handleNativeDockReuse(request(),{...env,APP_ENV:'production'})).status,404);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM sessions').get().n,0);
  } finally {sql.close();}
});
