import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import * as voice from '../scripts/run-dock-voice-window.mjs';
const {runNativeDockVoiceWindow, verifyNativeVoiceBindings}=voice;
import {mutateVoiceWindow} from '../cloudflare/src/general-ai-dock-staging-voice-window-control.js';

const database='c63255cf-c589-4f6b-99c7-2d2e437566b5';
const dbBinding={type:'d1',name:'DB',id:database};
const service={type:'service',name:'STAGING_AI',service:'bw-dock-private-ai-staging'};

test('private voice uploaded binding guard accepts only one isolated database and the intended service',()=>{
  verifyNativeVoiceBindings('workspace',[dbBinding,service]);
  verifyNativeVoiceBindings('backend',[dbBinding]);
  for(const bindings of [[{...dbBinding,id:'production'},service],[dbBinding,service,{...dbBinding,name:'EXTRA'}],[dbBinding],[dbBinding,{...service,service:'production'}],[dbBinding,service,service],null])
    assert.throws(()=>verifyNativeVoiceBindings('workspace',bindings),/dock_native_voice_/);
  assert.throws(()=>verifyNativeVoiceBindings('backend',[dbBinding,service]),/dock_native_voice_service/);
});

test('standard and sealed voice use native control, retain owner gates, and never require management D1 writes',()=>{
  const runner=readFileSync(new URL('../scripts/execute-dock-staging-research.mjs',import.meta.url),'utf8');
  const workflow=readFileSync(new URL('../.github/workflows/dock-protected-staging-bootstrap.yml',import.meta.url),'utf8');
  assert.doesNotMatch(runner,/DOCK_STAGING_D1_WRITE_TOKEN|createDockStagingD1|createDockFixtureAdapter|runDockVoiceWindow\(/);
  assert.doesNotMatch(workflow,/DOCK_STAGING_D1_WRITE_CLOUDFLARE_TOKEN/);
  assert.match(runner,/if\s*\(\(voiceDeployment \|\| vendor\) && !serviceAuth\)/);
  assert.match(runner,/if \(release735Voice && voiceControl && role === 'workspace'\)/);
  assert.match(runner,/verifyNativeVoiceBindings\(role, version.resources\?\.bindings\)/);
  assert.ok(runner.indexOf('verifyNativeVoiceBindings(role, version.resources?.bindings)') < runner.indexOf("attempted.add(role)"));
  assert.match(runner,/GITHUB_RUN_ATTEMPT !== '1'/);
  assert.match(runner,/Protected main moved before Dock rehearsal/);
  assert.match(workflow,/prevent_self_review==true/);
  assert.match(workflow,/can_admins_bypass == false/);
});

test('existing bound SQLite control creates only the synthetic fixture, reads it back, cleans and restores in order',async()=>{
  const sql=new DatabaseSync(':memory:');
  try{
    for(const name of ['dock-hosted-staging-auth-candidate.sql','dock-staging-voice-audit.sql'])
      sql.exec(readFileSync(new URL('../cloudflare/schema/'+name,import.meta.url),'utf8'));
    sql.prepare('INSERT INTO dock_staging_identity VALUES(1,?,?)').run(database,'dock-hosted-staging');
    const other='dock-fixture-'+'b'.repeat(32)+'-tenant';
    sql.prepare('INSERT INTO tenants(id,name) VALUES(?,?)').run(other,'Preserve');
    const DB={prepare(query){return{bind(...args){return{query,args,first:async()=>sql.prepare(query).get(...args)}}}},
      async batch(stmts){sql.exec('BEGIN');try{for(const st of stmts)sql.prepare(st.query).run(...st.args);sql.exec('COMMIT');return stmts.map(()=>({success:true}))}catch(error){sql.exec('ROLLBACK');throw error}}};
    let now=Date.now(); const deadline=now+240000,id='dock-fixture-'+'a'.repeat(32);
    const env={DB,APP_ENV:'staging',DOCK_STAGING_WORKSPACE_ORIGIN:'https://dock-staging.thebedesk.com',DOCK_STAGING_ADMISSION_ENABLED:'true',
      THEBE_LIVE_VOICE_ENABLED:'true',DOCK_VOICE_WINDOW_NATIVE:'true',DOCK_STAGING_VOICE_WINDOW_DEADLINE:String(deadline),
      DOCK_RESEARCH_FIXTURE_TENANT_ID:id+'-tenant',DOCK_RESEARCH_FIXTURE_USER_ID:id+'-user',
      DOCK_VOICE_WINDOW_CONTROL:'c'.repeat(64),DOCK_VOICE_WINDOW_SESSION_HASH:'d'.repeat(64),DOCK_VOICE_WINDOW_CSRF:'e'.repeat(64)};
    const calls=[];
    const result=await runNativeDockVoiceWindow({deadline,now:()=>now,wait:async ms=>{now+=ms},
      activate:async()=>{calls.push('activate');return {workspace:'test-w',backend:'test-b'}},
      verifyActive:async()=>calls.push('verifyActive'),
      control:async action=>{calls.push(action);await mutateVoiceWindow(env,action,now)},
      report:()=>assert.equal(sql.prepare('SELECT count(*) n FROM sessions').get().n,1),
      restore:async()=>{calls.push('restore');assert.deepEqual(sql.prepare('SELECT id FROM tenants').all().map(x=>x.id),[other])},
      verifyRestored:async()=>calls.push('verifyRestored')});
    assert.deepEqual(calls,['activate','verifyActive','absent','create','revoke','cleanup','absent','restore','verifyRestored']);
    assert.equal(result.syntheticCleanup,true);assert.equal(result.rollbackVerified,true);
  }finally{sql.close()}
});

test('native fixture creation transport failure still attempts revocation, drain, cleanup, readback and rollback',async()=>{
  let now=Date.now();const deadline=now+240000,calls=[];
  await assert.rejects(runNativeDockVoiceWindow({deadline,now:()=>now,
    wait:async ms=>{calls.push('drain');now+=ms},
    activate:async()=>({workspace:'w',backend:'b'}),verifyActive:async()=>{},
    control:async action=>{calls.push(action);if(action==='create')throw Error('ambiguous_create')},
    restore:async()=>calls.push('restore'),verifyRestored:async()=>calls.push('verifyRestored')}),/ambiguous_create/);
  assert.deepEqual(calls,['absent','create','revoke','drain','cleanup','absent','restore','verifyRestored']);
});
