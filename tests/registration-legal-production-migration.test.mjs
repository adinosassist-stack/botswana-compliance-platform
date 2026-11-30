import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {TARGET,FILE,OPERATION_FILES,SCHEMA_QUERY,approvalText,runMigration} from '../scripts/registration-legal-production-migration.mjs';
const sql=readFileSync(new URL('../cloudflare/migrations/20261129_registration_legal_acceptance.sql',import.meta.url),'utf8');
const current='a'.repeat(40),parent='b'.repeat(40),opHead='c'.repeat(40),releaseHead='d'.repeat(40),sourceHead='e'.repeat(40);
const workflow='.github/workflows/registration-legal-production-migration.yml';
function fixture(t){
 const db=new DatabaseSync(':memory:');db.exec("PRAGMA foreign_keys=ON;CREATE TABLE memberships(tenant_id TEXT,user_id TEXT,PRIMARY KEY(tenant_id,user_id));CREATE TABLE sentinel(value TEXT);INSERT INTO sentinel VALUES('preserve');");t.after(()=>db.close());
 const e={GITHUB_REPOSITORY:TARGET.repo,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_ACTOR:'adinosassist-stack',GITHUB_TRIGGERING_ACTOR:'adinosassist-stack',GITHUB_RUN_ID:'123',EXPECTED_SHA:current,GITHUB_SHA:current,MODE:'migrate',APPROVAL_COMMENT_ID:'789',CLOUDFLARE_ACCOUNT_ID:TARGET.account,D1_DATABASE_ID:TARGET.database,CLOUDFLARE_API_TOKEN:'offline-token',GH_TOKEN:'offline-gh-token'};
 const pr=(number,merge,head)=>({number,merge_commit_sha:merge,head:{sha:head},base:{ref:'main'},merged_at:'2026-11-29T00:00:00Z'});
 const approved=head=>[{id:1,state:'APPROVED',commit_id:head,user:{login:'thusico'}}];
 const passed=path=>({path,head_sha:current,status:'completed',conclusion:'success'});
 const responses={
  '/branches/main':{commit:{sha:current}},
  ['/commits/'+TARGET.integrationSource+'/pulls?per_page=100']:[pr(TARGET.integrationPr,TARGET.integrationSource,sourceHead)],
  ['/pulls/'+TARGET.integrationPr+'/reviews?per_page=100']:approved(sourceHead),
  ['/commits/'+TARGET.source+'/pulls?per_page=100']:[pr(TARGET.sourcePr,TARGET.source,sourceHead)],
  ['/commits/'+parent+'/pulls?per_page=100']:[pr(9001,parent,opHead)],
  ['/commits/'+current+'/pulls?per_page=100']:[pr(9002,current,releaseHead)],
  ['/pulls/'+TARGET.sourcePr+'/reviews?per_page=100']:approved(sourceHead),
  '/pulls/9001/reviews?per_page=100':approved(opHead),'/pulls/9002/reviews?per_page=100':approved(releaseHead),
  '/pulls/9001/files?per_page=100':OPERATION_FILES.map(filename=>({filename,status:'added'})),
  ['/actions/runs?head_sha='+opHead+'&per_page=100']:{workflow_runs:[{...passed(workflow),head_sha:opHead,event:'pull_request'}]},
  ['/actions/runs?head_sha='+current+'&per_page=100']:{workflow_runs:[passed('.github/workflows/main-governance-guard.yml'),passed('.github/workflows/recovery-ci.yml'),{...passed('.github/workflows/bf07-seal.yml'),head_branch:'main',event:'push',id:77}]},
  '/actions/runs/77/artifacts':{artifacts:[{id:78,name:'bf07-sealed-'+current,expired:false,digest:'sha256:'+'f'.repeat(64),expires_at:new Date(Date.now()+86400000).toISOString()}]},
  '/issues/comments/789':{user:{login:'thusico'},issue_url:'https://api.github.com/repos/'+TARGET.repo+'/issues/2735',body:approvalText(current)},
  '/actions/runs/123/approvals':[{user:{login:'thusico'},state:'approved',environments:[{name:'production'}]}]
 };
 const bindings=Object.entries({APP_ENV:'production',THEBE_GENERAL_AI_ENABLED:'true',THEBE_GENERAL_AI_RESEARCH_ENABLED:'true',THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:'true',THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD:'10000000',THEBE_GENERAL_AI_MODEL:'gpt-4.1-mini-2025-04-14',THEBE_GENERAL_AI_RESEARCH_PROVIDER:'openai'}).map(([name,text])=>({name,text,type:'plain_text'}));
 bindings.push({name:'DB',type:'d1',id:TARGET.database},{name:'GENERAL_AI_RATE_LIMITER',type:'ratelimit',namespace_id:'78212735',simple:{limit:6,period:60}});
 const w={bindings,active:[{version_id:TARGET.baselineVersion,percentage:100}],latest:TARGET.baselineVersion};
 const reports=[];let writes=0;
 const io={
  gh:async path=>{if(!(path in responses))throw Error('unexpected endpoint '+path);return structuredClone(responses[path])},
  git:async args=>{
   if(args[0]==='rev-parse')return args[1]==='HEAD'?current:parent;
   if(args[0]==='merge-base')return TARGET.integrationSource;
   if(args[0]==='diff')return [...OPERATION_FILES,'release/production.json'].join('\n');
   if(args[0]==='show')return JSON.stringify({schema:1,release:'production',sequence:688,sourceSha:parent});
   if(args[0]==='log')return current;
   throw Error('unexpected git');
  },
  readSql:async()=>sql,
  version:async()=>({ok:true,releaseSequence:686,sourceSha:TARGET.baselineSource,runtimeEntry:'release-governance-entry'}),
  worker:async()=>structuredClone(w),
  query:async query=>db.prepare(query).all(),bookmark:async()=> '000009de-00000000-00005132-offlinebookmark',
  executeSqlFile:async input=>{writes++;db.exec('BEGIN');try{db.exec(input);db.exec('COMMIT')}catch(error){db.exec('ROLLBACK');throw error}},
  report:async report=>reports.push(structuredClone(report))
 };
 return {e,io,db,responses,w,reports,writes:()=>writes,run:()=>runMigration(e,io)};
}
test('single pinned file creates exact consent schema, preserves other data and records recovery without touching Worker',async t=>{
 const f=fixture(t),r=await f.run();assert.equal(r.verified,true);assert.equal(r.imported,true);assert.equal(r.importAttempted,true);assert.equal(f.writes(),1);assert.equal(r.finalState,'complete');
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM registration_legal_acceptances').get().n,0);assert.equal(f.db.prepare('SELECT value FROM sentinel').get().value,'preserve');assert.equal(r.workerChanged,false);assert.ok(f.reports[0].recoveryBookmark);
});
test('inspect never imports; complete schema rerun is a no-op',async t=>{
 const f=fixture(t);f.e.MODE='inspect';assert.equal((await f.run()).finalState,'absent');assert.equal(f.writes(),0);
 f.db.exec(sql);f.e.MODE='migrate';assert.equal((await f.run()).imported,false);assert.equal(f.writes(),0);
});
test('wrong identity, mode, resource or expected source refuse before SQL import',async t=>{
 for(const patch of [{GITHUB_ACTOR:'thusico'},{GITHUB_TRIGGERING_ACTOR:'thusico'},{GITHUB_EVENT_NAME:'push'},{GITHUB_REF:'refs/heads/other'},{EXPECTED_SHA:parent},{MODE:'deploy'},{D1_DATABASE_ID:'other'},{CLOUDFLARE_ACCOUNT_ID:'other'},{APPROVAL_COMMENT_ID:'bad'}]){
  const f=fixture(t);Object.assign(f.e,patch);await assert.rejects(f.run(),/refused/);assert.equal(f.writes(),0);
 }
});
test('stale reviews, unrelated operations, expired seal and missing operational/environment approvals refuse writes',async t=>{
 const mutations=[
  f=>f.responses['/branches/main'].commit.sha=parent,
  f=>f.responses['/pulls/9001/reviews?per_page=100'][0].commit_id=current,
  f=>f.responses['/pulls/9002/reviews?per_page=100'][0].state='DISMISSED',
  f=>f.responses['/pulls/'+TARGET.sourcePr+'/reviews?per_page=100'][0].user.login='adinosassist-stack',
  f=>f.responses['/pulls/9001/files?per_page=100'][0].filename='cloudflare/src/worker.js',
  f=>f.responses['/actions/runs/77/artifacts'].artifacts[0].expired=true,
  f=>f.responses['/actions/runs/77/artifacts'].artifacts[0].expires_at='2000-01-01T00:00:00Z',
  f=>f.responses['/actions/runs?head_sha='+current+'&per_page=100'].workflow_runs[1].conclusion='failure',
  f=>f.responses['/actions/runs?head_sha='+opHead+'&per_page=100'].workflow_runs[0].conclusion='failure',
  f=>f.responses['/issues/comments/789'].body=approvalText(parent),
  f=>f.responses['/issues/comments/789'].user.login='adinosassist-stack',
  f=>f.responses['/issues/comments/789'].issue_url='https://example.invalid',
  f=>f.responses['/actions/runs/123/approvals'][0].user.login='adinosassist-stack',
  f=>f.responses['/actions/runs/123/approvals'][0].state='rejected'
 ];
 for(const mutate of mutations){const f=fixture(t);mutate(f);await assert.rejects(f.run(),/refused/);assert.equal(f.writes(),0);}
});
test('manifest or unrelated runtime source drift is rejected',async t=>{
 for(const mutate of [
  f=>{const git=f.io.git;f.io.git=async args=>args[0]==='diff'?'cloudflare/src/worker.js':git(args)},
  f=>{const git=f.io.git;f.io.git=async args=>args[0]==='show'?JSON.stringify({schema:1,release:'production',sequence:687,sourceSha:parent}):git(args)},
  f=>{const git=f.io.git;f.io.git=async args=>args[0]==='merge-base'?parent:git(args)}
 ]){const f=fixture(t);mutate(f);await assert.rejects(f.run(),/refused/);assert.equal(f.writes(),0);}
});
test('checksum mismatch, missing bookmark, unhealthy DB and partial schema stop before import',async t=>{
 for(const mutate of [
  f=>f.io.readSql=async()=>sql+' ',f=>f.io.bookmark=async()=>'',
  f=>{const query=f.io.query;f.io.query=async sql=>sql==='PRAGMA foreign_key_check'?[{table:'unrelated'}]:query(sql)},
  f=>f.db.exec(sql.slice(0,sql.indexOf('CREATE TRIGGER')))
 ]){const f=fixture(t);mutate(f);await assert.rejects(f.run(),/refused/);assert.equal(f.writes(),0);}
});
test('immutable active runtime, DB binding and capped AI profile drift stop imports',async t=>{
 for(const mutate of [f=>f.w.latest='other',f=>f.w.active[0].percentage=99,f=>f.w.bindings.find(b=>b.name==='DB').id='other',f=>f.w.bindings.find(b=>b.name==='THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD').text='20000000',f=>f.w.bindings.find(b=>b.name==='GENERAL_AI_RATE_LIMITER').simple.limit=60]){
  const f=fixture(t);mutate(f);await assert.rejects(f.run(),/refused/);assert.equal(f.writes(),0);
 }
});
test('main drift at final authority recheck aborts before file execution',async t=>{
 const f=fixture(t),gh=f.io.gh;let reads=0;f.io.gh=async path=>path==='/branches/main'&&++reads>1?{commit:{sha:parent}}:gh(path);
 await assert.rejects(f.run(),/main_drift/);assert.equal(f.writes(),0);
});
test('failed atomic file import rolls back and is never automatically retried',async t=>{
 const f=fixture(t);let attempts=0;
 f.io.executeSqlFile=async input=>{attempts++;f.db.exec('BEGIN');try{f.db.exec(input);f.db.exec('invalid offline sql')}catch(error){f.db.exec('ROLLBACK');throw error}};
 await assert.rejects(f.run());assert.equal(attempts,1);assert.equal(f.db.prepare(SCHEMA_QUERY).all().length,0);assert.equal(f.reports.at(-1).importAttempted,true);assert.equal(f.reports.at(-1).verified,undefined);
});
test('postcondition failure cannot report success or start another import',async t=>{
 const f=fixture(t);let attempts=0;f.io.executeSqlFile=async()=>{attempts++};await assert.rejects(f.run(),/migration_postcondition/);assert.equal(attempts,1);assert.ok(f.reports.every(r=>!r.verified));
});

test('workflow keeps credentials and writes behind owner-only protected production gate',()=>{
 const workflowText=readFileSync(new URL('../.github/workflows/registration-legal-production-migration.yml',import.meta.url),'utf8');
 assert.match(workflowText,/environment: production/);assert.match(workflowText,/group: thebe-desk-production/);assert.match(workflowText,/github.actor == 'adinosassist-stack'/);assert.match(workflowText,/github.triggering_actor == 'adinosassist-stack'/);assert.match(workflowText,/needs: qualify/);assert.match(workflowText,/default: inspect/);
 assert.ok(workflowText.indexOf('CLOUDFLARE_API_TOKEN:')>workflowText.indexOf('Execute only reviewed consent schema operation'));
 const implementation=readFileSync(new URL('../scripts/registration-legal-production-migration.mjs',import.meta.url),'utf8');
 assert.match(implementation,/'show',TARGET.source\+': '\+FILE.path|\['show',TARGET.source\+': '\+FILE.path|\['show',TARGET.source\+':'\+FILE.path/);
 assert.match(implementation,/'d1','execute','bw-compliance-os','--remote','--file'/);
 assert.doesNotMatch(implementation,/['"]deploy['"]|['"]DROP TABLE|['"]DELETE FROM|restore\(/i);
});

test('reviewed refresh of the same four operation files is accepted; renamed operation files refuse',async t=>{
 const f=fixture(t);f.responses['/pulls/9001/files?per_page=100'].forEach(x=>x.status='modified');
 assert.equal((await f.run()).verified,true);
 const denied=fixture(t);denied.responses['/pulls/9001/files?per_page=100'][0].status='renamed';
 await assert.rejects(denied.run(),/operation_scope/);assert.equal(denied.writes(),0);
});
