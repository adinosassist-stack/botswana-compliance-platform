import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {execFile as rawExecFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

export const TARGET=Object.freeze({repo:'adinosassist-stack/botswana-compliance-platform',
 release:'799dcf9a0975d972037634f9110694e51e6f55af',source:'ec1ea45ac9f1cb6bb117258a045d8d5ad91bda82',
 account:'ddd23cab31928a4bb3d4998df9b26d1d',database:'8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce',
 worker:'bw-compliance-os',version:'1d79a5a9-ef39-4e13-8922-87da3c3bec2f',approval:7256646868,
 sealRun:46264566215,sealArtifact:15312265389});
export const FILES=Object.freeze([
 {path:'cloudflare/schema/general-ai-shared-budget.sql',sha:'8757cd0d08f0ffcf60b197c6138e1f4c1062b312ebf655ac94272850a3e4f548'},
 {path:'cloudflare/schema/general-ai-shared-budget-settlement.sql',sha:'edcb3ced82fca3e0f66f7e08b89247a3c32d6db5e5dd4c415c774d0c058efa86'}
]);
export const OPERATION_FILES=Object.freeze(['.github/workflows/general-ai-production-migration.yml',
 'scripts/general-ai-production-migration.mjs','tests/general-ai-production-migration.test.mjs',
 'docs/general-ai-production-migration-runner.md']);
const FLAGS=['THEBE_GENERAL_AI_ENABLED','THEBE_GENERAL_AI_RESEARCH_ENABLED'];
const schemaQuery="SELECT type,name,sql FROM sqlite_master WHERE name LIKE 'general_ai_global_%' ORDER BY type,name";
const hash=s=>createHash('sha256').update(s).digest('hex');
const refuse=code=>{throw Error('general_ai_migration_refused:'+code)};
const canonical=s=>String(s).replace(/--[^\n]*/g,'').replace(/\bIF\s+NOT\s+EXISTS\b/gi,'').replace(/\s+/g,' ').trim().replace(/;$/,'');
export function schemaMatches(actual,expected){
 return actual.length===expected.length&&expected.every(e=>actual.some(a=>a.type===e.type&&a.name===e.name&&canonical(a.sql)===canonical(e.sql)));
}
export function expectedSchemas(sql){
 const db=new DatabaseSync(':memory:');
 try{db.exec(sql[0]);const initial=db.prepare(schemaQuery).all();db.exec(sql[1]);return {initial,complete:db.prepare(schemaQuery).all()};}
 finally{db.close()}
}
export function validateInvocation(e){
 if(e.GITHUB_REPOSITORY!==TARGET.repo||e.GITHUB_EVENT_NAME!=='workflow_dispatch'||e.GITHUB_REF!=='refs/heads/main'||
  e.GITHUB_ACTOR!=='adinosassist-stack'||e.GITHUB_TRIGGERING_ACTOR!=='adinosassist-stack'||
  !/^[a-f0-9]{40}$/.test(e.EXPECTED_SHA||'')||e.EXPECTED_SHA!==e.GITHUB_SHA||
  !/^\d+$/.test(e.GITHUB_RUN_ID||'')||!['inspect','migrate'].includes(e.MODE))refuse('invocation');
 if(e.CLOUDFLARE_ACCOUNT_ID!==TARGET.account||e.D1_DATABASE_ID!==TARGET.database||!e.CLOUDFLARE_API_TOKEN||!e.GH_TOKEN)refuse('credentials_or_target');
}
export async function verifyAuthority(e,io){
 validateInvocation(e);
 if((await io.git(['rev-parse','HEAD'])).trim()!==e.EXPECTED_SHA)refuse('checkout');
 if((await io.git(['log','--first-parent','-1','--format=%H','--','release/production.json'])).trim()!==TARGET.release)refuse('release_manifest_drift');
 const diff=(await io.git(['diff','--name-only',TARGET.release,e.EXPECTED_SHA])).trim().split('\n').filter(Boolean);
 if(!diff.length||diff.some(p=>!OPERATION_FILES.includes(p)))refuse('runtime_or_unrelated_source_drift');
 const main=await io.gh('/branches/main');if(main.commit.sha!==e.EXPECTED_SHA)refuse('main_drift');
 const pulls=await io.gh('/commits/'+e.EXPECTED_SHA+'/pulls?per_page=100');
 const matches=pulls.filter(p=>p.merged_at&&p.base?.ref==='main'&&p.merge_commit_sha===e.EXPECTED_SHA);
 if(matches.length!==1)refuse('merged_pr');const pr=matches[0];
 const reviews=(await io.gh('/pulls/'+pr.number+'/reviews?per_page=100')).filter(r=>r.user?.login==='thusico').sort((a,b)=>b.id-a.id);
 if(reviews[0]?.state!=='APPROVED'||reviews[0]?.commit_id!==pr.head.sha)refuse('independent_source_review');
 const headRuns=await io.gh('/actions/runs?head_sha='+pr.head.sha+'&per_page=100');
 if(!headRuns.workflow_runs.some(r=>r.path==='.github/workflows/general-ai-production-migration.yml'&&r.event==='pull_request'&&r.head_sha===pr.head.sha&&r.status==='completed'&&r.conclusion==='success'))refuse('operation_qualification');
 const runs=(await io.gh('/actions/runs?head_sha='+e.EXPECTED_SHA+'&per_page=100')).workflow_runs;
 for(const path of ['.github/workflows/main-governance-guard.yml','.github/workflows/recovery-ci.yml'])
  if(!runs.some(r=>r.path===path&&r.head_sha===e.EXPECTED_SHA&&r.status==='completed'&&r.conclusion==='success'))refuse('main_qualification');
 const seal=await io.gh('/actions/runs/'+TARGET.sealRun);
 if(seal.head_sha!==TARGET.release||seal.conclusion!=='success'||seal.status!=='completed')refuse('release_seal');
 const artifacts=await io.gh('/actions/runs/'+TARGET.sealRun+'/artifacts');
 if(!artifacts.artifacts.some(a=>a.id===TARGET.sealArtifact&&!a.expired))refuse('release_artifact');
 const approval=await io.gh('/issues/comments/'+TARGET.approval);
 const text=String(approval.body||'');
 if(hash(text.replace(/\r\n/g,'\n').trim())!=='01e3e8c56ab1516a6bcb50cb6dac4bdd8c2d333cdf75500434aa9ae8b7cfb92b'||approval.user?.login!=='thusico'||!text.startsWith('I independently approve the budget migration and General AI/research activation package')||
  ![TARGET.release,TARGET.database,...FLAGS,'US$10','qualified atomic migration path'].every(s=>text.includes(s)))refuse('independent_operational_approval');
 const approvals=await io.gh('/actions/runs/'+e.GITHUB_RUN_ID+'/approvals');
 const independent=approvals.filter(a=>a.user?.login==='thusico'&&a.environments?.some(x=>x.name==='production'));
 if(!independent.length||independent.some(a=>a.state!=='approved'))refuse('protected_environment_approval');
 return {pr:pr.number,head:pr.head.sha,approval:TARGET.approval};
}
export async function runMigration(e,io){
 const authority=await verifyAuthority(e,io);
 const sql=[];for(const f of FILES){const s=await io.readSql(f.path);if(hash(s)!==f.sha)refuse('sql_checksum');sql.push(s)}
 const expected=expectedSchemas(sql);
 const assertRuntime=async()=>{
  const v=await io.version();if(v.ok!==true||v.releaseSequence!==685||v.sourceSha!==TARGET.source||v.runtimeEntry!=='release-governance-entry')refuse('live_release');
  const {bindings,active,latest}=await io.worker();
  if(active.length!==1||active[0].version_id!==TARGET.version||active[0].percentage!==100||latest!==TARGET.version)refuse('worker_version_drift');
  for(const n of FLAGS)if(bindings.find(b=>b.name===n)?.text!=='false')refuse('feature_not_off');
  const wanted={APP_ENV:'production',THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:'true',THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD:'10000000',
   THEBE_GENERAL_AI_MODEL:'gpt-4.1-mini-2025-04-14',THEBE_GENERAL_AI_RESEARCH_PROVIDER:'openai'};
  if(Object.entries(wanted).some(([k,v])=>bindings.find(b=>b.name===k)?.text!==v)||bindings.find(b=>b.name==='DB')?.id!==TARGET.database)refuse('binding_profile');
  const limiter=bindings.find(b=>b.name==='GENERAL_AI_RATE_LIMITER');
  if(limiter?.namespace_id!=='78212735'||limiter.simple?.limit!==6||limiter.simple?.period!==60||
   !bindings.some(b=>b.name==='OPENAI_API_KEY'&&b.type==='secret_text'))refuse('limiter_or_secret_binding');
 };
 const health=async()=>{
  const quick=await io.query('PRAGMA quick_check'),fk=await io.query('PRAGMA foreign_key_check');
  if(quick.length!==1||quick[0].quick_check!=='ok'||fk.length)refuse('database_health');
 };
 await assertRuntime();await health();
 const report={operationSha:e.EXPECTED_SHA,release:TARGET.release,workerVersion:TARGET.version,
  database:TARGET.database,mode:e.MODE,authority,files:FILES,stages:[],flagsChanged:false};
 const readState=async()=>{
  const objects=await io.query(schemaQuery);
  if(!objects.length)return 'absent';
  if(schemaMatches(objects,expected.complete))return 'complete';
  if(schemaMatches(objects,expected.initial))return 'initial';
  refuse('incompatible_schema');
 };
 let state=await readState();report.initialState=state;
 const bookmark=await io.bookmark();if(!/^\w[\w-]+$/.test(bookmark||''))refuse('recovery_bookmark');report.recoveryBookmark=bookmark;
 await io.report(report);
 if(e.MODE==='inspect'){report.verified=true;await io.report(report);return report}
 if(state!=='complete'){
  for(const index of (state==='absent'?[0,1]:[1])){
   await verifyAuthority(e,io);await assertRuntime();await health();
   if(await readState()!==state)refuse('concurrent_schema_drift');
   await io.executeSqlFile(FILES[index],sql[index]);
   state=await readState();if(state!==(index===0?'initial':'complete'))refuse('migration_postcondition');
   report.stages.push(FILES[index].path);await io.report(report);
  }
 }
 await assertRuntime();await health();
 report.finalState=await readState();if(report.finalState!=='complete')refuse('incomplete_schema');
 report.verified=true;await io.report(report);return report;
}

async function main(){
 const e=process.env;validateInvocation(e);
 const exec=promisify(rawExecFile);
 const root=join(e.RUNNER_TEMP||'/tmp','thebe-general-ai-migration');await mkdir(root,{recursive:true});
 const gh=async path=>{
  const r=await fetch('https://api.github.com/repos/'+TARGET.repo+path,{headers:{authorization:'Bearer '+e.GH_TOKEN,accept:'application/vnd.github+json'},redirect:'error',signal:AbortSignal.timeout(30000)});
  if(!r.ok)refuse('github_api_'+r.status);return r.json();
 };
 const cf=async(path,body)=>{
  const r=await fetch('https://api.cloudflare.com/client/v4/accounts/'+TARGET.account+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+e.CLOUDFLARE_API_TOKEN,'content-type':'application/json'},body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(30000)});
  const v=await r.json();if(!r.ok||v.success!==true)refuse('cloudflare_api_'+r.status);return v.result;
 };
 const db='/d1/database/'+TARGET.database,worker='/workers/scripts/'+TARGET.worker;
 const config=join(root,'wrangler.toml');
 await writeFile(config,`name = "thebe-general-ai-approved-migration"\ncompatibility_date = "2026-09-03"\naccount_id = "${TARGET.account}"\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "bw-compliance-os"\ndatabase_id = "${TARGET.database}"\n`,{mode:0o600});
 const io={gh,git:async args=>(await exec('git',args)).stdout,
  readSql:async path=>(await exec('git',['show',TARGET.release+':'+path],{maxBuffer:1024*1024})).stdout,
  query:async sql=>{const r=await cf(db+'/query',{sql});if(!r.length||r.some(x=>!x.success||x.meta?.rows_written))refuse('readonly_query');return r.flatMap(x=>x.results)},
  bookmark:async()=>(await cf(db+'/time_travel/bookmark')).bookmark,
  worker:async()=>{const s=await cf(worker+'/settings'),d=await cf(worker+'/deployments'),v=await cf(worker+'/versions');return {bindings:s.bindings,active:d.deployments[0].versions,latest:v.items[0].id}},
  version:async()=>{const r=await fetch('https://thebedesk.com/api/version',{redirect:'error',signal:AbortSignal.timeout(15000)});if(!r.ok)refuse('version_unavailable');return r.json()},
  executeSqlFile:async(f,sql)=>{
   if(!e.WRANGLER_JS)refuse('wrangler_missing');
   const file=join(root,f.path.split('/').at(-1));await writeFile(file,sql,{mode:0o600});
   if(!(await exec(process.execPath,[e.WRANGLER_JS,'--version'])).stdout.includes('4.135.0'))refuse('wrangler_version');
   try{await exec(process.execPath,[e.WRANGLER_JS,'d1','execute','bw-compliance-os','--remote','--file',file,'--config',config,'--yes','--json'],{maxBuffer:1024*1024,timeout:180000});}
   catch{refuse('sql_file_import_failed_no_automatic_retry')}
  },
  report:async r=>{await writeFile(join(root,'report.json'),JSON.stringify(r,null,2)+'\n',{mode:0o600})}
 };
 const result=await runMigration(e,io);console.log(JSON.stringify(result));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{console.error(error.message?.startsWith('general_ai_migration_refused:')?error.message:'general_ai_migration_failed');process.exitCode=1});
