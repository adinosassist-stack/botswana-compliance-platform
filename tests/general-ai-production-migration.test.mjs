import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {TARGET,FILES,OPERATION_FILES,validateInvocation,runMigration} from '../scripts/general-ai-production-migration.mjs';
const op='a'.repeat(40),head='b'.repeat(40);
const env={GITHUB_REPOSITORY:TARGET.repo,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',
 GITHUB_ACTOR:'adinosassist-stack',GITHUB_TRIGGERING_ACTOR:'adinosassist-stack',EXPECTED_SHA:op,GITHUB_SHA:op,
 GITHUB_RUN_ID:'123',MODE:'migrate',CLOUDFLARE_ACCOUNT_ID:TARGET.account,D1_DATABASE_ID:TARGET.database,
 GH_TOKEN:'synthetic-gh',CLOUDFLARE_API_TOKEN:'synthetic-cf'};
const sql=FILES.map(f=>readFileSync(new URL('../'+f.path,import.meta.url),'utf8'));
const approval={user:{login:'thusico'},body:"I independently approve the budget migration and General AI/research activation package recorded in this PR for Release 685 at SHA 799dcf9a0975d972037634f9110694e51e6f55af.\n\nApply only the two reviewed, checksum-pinned budget SQL files, in the documented order, to production D1 8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce. Execution requires fresh recovery readiness, a qualified atomic migration path and successful schema verification.\n\nThen enable only THEBE_GENERAL_AI_ENABLED and THEBE_GENERAL_AI_RESEARCH_ENABLED on bw-compliance-os, preserving the shared US$10 UTC-calendar-month cap and all other settings. Voice is excluded.\n\nPreserve the recorded optional-test waiver and unverified provider outcomes. Rollback restores both switches to false and retains the budget ledger. No other production changes are approved."};
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE unrelated_business(id INTEGER PRIMARY KEY, value TEXT); INSERT INTO unrelated_business VALUES(1,'preserve');");
 const calls=[],imports=[],reports=[];
 const binding=(name,text)=>({name,type:'plain_text',text});
 const state={main:op,diff:OPERATION_FILES.join('\n'),review:[{id:1,state:'APPROVED',commit_id:head,user:{login:'thusico'}}],
  approval:structuredClone(approval),protected:[{state:'approved',user:{login:'thusico'},environments:[{name:'production'}]}],
  sql:sql.slice(),version:{ok:true,releaseSequence:685,sourceSha:TARGET.source,runtimeEntry:'release-governance-entry'},
  worker:{active:[{version_id:TARGET.version,percentage:100}],latest:TARGET.version,bindings:[
   binding('THEBE_GENERAL_AI_ENABLED','false'),binding('THEBE_GENERAL_AI_RESEARCH_ENABLED','false'),binding('APP_ENV','production'),
   binding('THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED','true'),binding('THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD','10000000'),
   binding('THEBE_GENERAL_AI_MODEL','gpt-4.1-mini-2025-04-14'),binding('THEBE_GENERAL_AI_RESEARCH_PROVIDER','openai'),
   {name:'DB',type:'d1',id:TARGET.database},{name:'OPENAI_API_KEY',type:'secret_text'},
   {name:'GENERAL_AI_RATE_LIMITER',type:'ratelimit',namespace_id:'78212735',simple:{limit:6,period:60}}]},
  badHealth:false,qualify:true,artifact:true,failImport:0};
 const io={
  git:async args=>args[0]==='rev-parse'?op:args[0]==='log'?TARGET.release:state.diff,
  gh:async path=>{
   calls.push(path);
   if(path==='/branches/main')return {commit:{sha:state.main}};
   if(path.includes('/commits/'))return [{number:1,merged_at:'now',merge_commit_sha:op,base:{ref:'main'},head:{sha:head}}];
   if(path.includes('/reviews?'))return state.review;
   if(path.includes('head_sha='+head))return {workflow_runs:state.qualify?[{path:'.github/workflows/general-ai-production-migration.yml',head_sha:head,event:'pull_request',status:'completed',conclusion:'success'}]:[]};
   if(path.includes('head_sha='+op))return {workflow_runs:['main-governance-guard','recovery-ci'].map(p=>({path:'.github/workflows/'+p+'.yml',head_sha:op,status:'completed',conclusion:'success'}))};
   if(path==='/actions/runs/'+TARGET.sealRun)return {head_sha:TARGET.release,status:'completed',conclusion:'success'};
   if(path.endsWith('/artifacts'))return {artifacts:[{id:TARGET.sealArtifact,expired:!state.artifact}]};
   if(path.includes('/issues/comments/'))return state.approval;
   if(path.endsWith('/approvals'))return state.protected;
   throw Error('unexpected_github_endpoint');
  },
  readSql:async path=>state.sql[FILES.findIndex(f=>f.path===path)],
  worker:async()=>structuredClone(state.worker),version:async()=>state.version,
  query:async query=>state.badHealth&&query==='PRAGMA quick_check'?[{quick_check:'bad'}]:db.prepare(query).all(),
  bookmark:async()=>{calls.push('bookmark');return 'test-bookmark-before-migration'},
  report:async r=>reports.push(structuredClone(r)),
  executeSqlFile:async(f,s)=>{
   imports.push(f.path);assert.equal(s,sql[FILES.indexOf(f)]);
   // Real SQLite transaction models the official file-import rollback boundary.
   db.exec('BEGIN');try{db.exec(s);if(state.failImport===imports.length)throw Error('file_import_failure');db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}
  }
 };
 return {db,state,io,calls,imports,reports};
}
test('only explicit owner dispatch on exact production operation is eligible',()=>{
 validateInvocation(env);
 for(const patch of [{GITHUB_EVENT_NAME:'push'},{GITHUB_ACTOR:'thusico'},{GITHUB_TRIGGERING_ACTOR:'thusico'},
  {GITHUB_REF:'refs/heads/branch'},{GITHUB_SHA:'c'.repeat(40)},{EXPECTED_SHA:'short'},{MODE:'activate'},
  {D1_DATABASE_ID:'other'},{CLOUDFLARE_ACCOUNT_ID:'other'},{GH_TOKEN:''},{CLOUDFLARE_API_TOKEN:''}])
  assert.throws(()=>validateInvocation({...env,...patch}),/refused/);
});
test('real SQL: applies only pinned files in order, preserves unrelated data, keeps flags off',async t=>{
 const f=fixture(t),r=await runMigration(env,f.io);
 assert.equal(r.verified,true);assert.equal(r.finalState,'complete');assert.deepEqual(f.imports,FILES.map(f=>f.path));
 assert.equal(f.db.prepare('SELECT value FROM unrelated_business').get().value,'preserve');
 assert.equal(f.calls.includes('bookmark'),true);assert.equal(r.flagsChanged,false);
 assert.ok(f.reports[0].recoveryBookmark);assert.equal(f.reports[0].stages.length,0);
 assert.equal(f.db.prepare("SELECT count(*) n FROM general_ai_global_reservation").get().n,0);
});
test('inspect performs no writes and complete reruns do not reimport',async t=>{
 const f=fixture(t);await runMigration({...env,MODE:'inspect'},f.io);assert.equal(f.imports.length,0);
 assert.equal(f.db.prepare("SELECT count(*) n FROM sqlite_master WHERE name LIKE 'general_ai_global_%'").get().n,0);
 await runMigration(env,f.io);await runMigration(env,f.io);assert.equal(f.imports.length,2);
});
test('existing reviewed original schema resumes only settlement file',async t=>{
 const f=fixture(t);f.db.exec(sql[0]);const r=await runMigration(env,f.io);
 assert.equal(r.initialState,'initial');assert.deepEqual(f.imports,[FILES[1].path]);
});
test('a failed settlement file rolls back and never enables flags or automatically retries',async t=>{
 const f=fixture(t);f.state.failImport=2;await assert.rejects(()=>runMigration(env,f.io),/file_import_failure/);
 assert.equal(f.imports.length,2);
 assert.equal(f.db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='general_ai_global_settlement'").get().n,0);
 assert.ok(f.db.prepare("SELECT sql FROM sqlite_master WHERE name='general_ai_global_no_reset'").get().sql.includes('NEW.reserved_micro_usd<OLD.reserved_micro_usd'));
 assert.equal(f.state.worker.bindings.find(b=>b.name==='THEBE_GENERAL_AI_ENABLED').text,'false');
});
for(const [name,mutate] of [
 ['current main drift',f=>{f.state.main='c'.repeat(40)}],
 ['runtime source change',f=>{f.state.diff+='\ncloudflare/src/agentic-core.js'}],
 ['wrong review head',f=>{f.state.review[0].commit_id='c'.repeat(40)}],
 ['dismissed source review',f=>{f.state.review[0].state='DISMISSED'}],
 ['missing source qualification',f=>{f.state.qualify=false}],
 ['expired release artifact',f=>{f.state.artifact=false}],
 ['wrong operational approver',f=>{f.state.approval.user.login='adinosassist-stack'}],
 ['wrong approved release',f=>{f.state.approval.body=f.state.approval.body.replace(TARGET.release,'wrong')}],
 ['missing protected approval',f=>{f.state.protected=[]}],
 ['owner cannot approve own protected operation',f=>{f.state.protected[0].user.login='adinosassist-stack'}],
 ['changed approved SQL',f=>{f.state.sql[0]+='\nSELECT 1;'}],
 ['unexpected Worker version',f=>{f.state.worker.active[0].version_id='different'}],
 ['different latest upload',f=>{f.state.worker.latest='different'}],
 ['flag unexpectedly enabled',f=>{f.state.worker.bindings[0].text='true'}],
 ['wrong model',f=>{f.state.worker.bindings.find(b=>b.name==='THEBE_GENERAL_AI_MODEL').text='other'}],
 ['different live source',f=>{f.state.version.sourceSha='c'.repeat(40)}],
 ['database health failure',f=>{f.state.badHealth=true}],
 ['incompatible existing object',f=>{f.db.exec('CREATE TABLE general_ai_global_reservation(wrong TEXT)')}]
])test(name+' refuses before import',async t=>{const f=fixture(t);mutate(f);await assert.rejects(()=>runMigration(env,f.io),/refused/);assert.equal(f.imports.length,0)});
test('authority is rechecked immediately before every file',async t=>{
 const f=fixture(t),execute=f.io.executeSqlFile;
 f.io.executeSqlFile=async(...args)=>{await execute(...args);f.state.main='c'.repeat(40)};
 await assert.rejects(()=>runMigration(env,f.io),/main_drift/);assert.equal(f.imports.length,1);
});
test('workflow exposes no automatic migration, arbitrary SQL, activation or alternate database',()=>{
 const y=readFileSync(new URL('../.github/workflows/general-ai-production-migration.yml',import.meta.url),'utf8');
 assert.match(y,/default: inspect/);assert.match(y,/environment: production/);assert.match(y,/group: thebe-desk-production/);
 assert.match(y,/github\.actor == 'adinosassist-stack'/);assert.doesNotMatch(y,/\n  push:|pull_request_target|--command|secret put|wrangler deploy/);
});
test('an edited or revoked operational approval cannot reuse the pinned decision',async t=>{
 const f=fixture(t);f.state.approval.body+='\nApproval revoked.';
 await assert.rejects(()=>runMigration(env,f.io),/operational_approval/);assert.equal(f.imports.length,0);
});
test('a rejected protected decision cannot be hidden behind an earlier approval',async t=>{
 const f=fixture(t);f.state.protected.push({state:'rejected',user:{login:'thusico'},environments:[{name:'production'}]});
 await assert.rejects(()=>runMigration(env,f.io),/protected_environment_approval/);assert.equal(f.imports.length,0);
});
