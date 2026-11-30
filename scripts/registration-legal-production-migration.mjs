import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {execFile as rawExecFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

export const TARGET=Object.freeze({repo:'adinosassist-stack/botswana-compliance-platform',source:'ccda3f0c7ee22bf842d6eebd8d380b647d73ef15',sourcePr:2951,integrationSource:'4a0cf9f469c3f448ce087e012a1d7896be6a67ce',integrationPr:2954,
 account:'ddd23cab31928a4bb3d4998df9b26d1d',database:'8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce',worker:'bw-compliance-os',
 baselineVersion:'0bd62548-9756-4368-a30c-b97ad8545dd7',baselineSource:'8bdeb7145e3559f3364208dfc603421248523d03',sequence:688});
export const FILE=Object.freeze({path:'cloudflare/migrations/20261129_registration_legal_acceptance.sql',sha:'ea6fa7561e42b2b1baf123409f599752ff72ae997f0b46916c85d166b7a10bcf'});
export const OPERATION_FILES=Object.freeze(['.github/workflows/registration-legal-production-migration.yml','scripts/registration-legal-production-migration.mjs','tests/registration-legal-production-migration.test.mjs','docs/registration-legal-production-migration.md']);
export const SCHEMA_QUERY="SELECT type,name,sql FROM sqlite_master WHERE name IN ('registration_legal_acceptances','registration_legal_acceptances_no_update') ORDER BY type,name";
const hash=s=>createHash('sha256').update(s).digest('hex');
const refuse=code=>{throw Error('registration_legal_migration_refused:'+code)};
const canonical=rows=>rows.map(({type,name,sql})=>({type,name,sql:String(sql||'').replace(/\s+/g,'').toLowerCase()})).sort((a,b)=>a.name.localeCompare(b.name));
export function expectedSchema(sql){const db=new DatabaseSync(':memory:');try{db.exec(sql);return db.prepare(SCHEMA_QUERY).all()}finally{db.close()}}
export function approvalText(sha){return `I independently approve ONLY the registration legal acceptance schema migration for Release 688 at SHA ${sha}, using reviewed source ${TARGET.source}. Apply only ${FILE.path} (SHA256 ${FILE.sha}) to production D1 ${TARGET.database} in Cloudflare account ${TARGET.account}. Execution requires fresh recovery readiness, the qualified whole-file migration path, no schema or runtime drift, and exact post-migration verification. No Worker deployment, feature activation, backfill, payment, entitlement change, PostgreSQL operation or other production change is approved. Retain the consent schema and any evidence during rollback; do not drop tables or restore production automatically.`}
export function validateInvocation(e){
 if(e.GITHUB_REPOSITORY!==TARGET.repo||e.GITHUB_EVENT_NAME!=='workflow_dispatch'||e.GITHUB_REF!=='refs/heads/main'||
 e.GITHUB_ACTOR!=='adinosassist-stack'||e.GITHUB_TRIGGERING_ACTOR!=='adinosassist-stack'||!/^\d+$/.test(e.GITHUB_RUN_ID||'')||
 !/^[a-f0-9]{40}$/.test(e.EXPECTED_SHA||'')||e.EXPECTED_SHA!==e.GITHUB_SHA||!['inspect','migrate'].includes(e.MODE)||!/^\d+$/.test(e.APPROVAL_COMMENT_ID||''))refuse('invocation');
 if(e.CLOUDFLARE_ACCOUNT_ID!==TARGET.account||e.D1_DATABASE_ID!==TARGET.database||!e.CLOUDFLARE_API_TOKEN||!e.GH_TOKEN)refuse('credentials_or_target');
}
async function reviewedPr(io,sha){
 const pulls=await io.gh('/commits/'+sha+'/pulls?per_page=100');
 const matches=pulls.filter(p=>p.merged_at&&p.base?.ref==='main'&&p.merge_commit_sha===sha);
 if(matches.length!==1)refuse('merged_pr');const pr=matches[0];
 const reviews=(await io.gh('/pulls/'+pr.number+'/reviews?per_page=100')).filter(r=>r.user?.login==='thusico').sort((a,b)=>b.id-a.id);
 if(reviews[0]?.state!=='APPROVED'||reviews[0]?.commit_id!==pr.head.sha)refuse('independent_source_review');
 return pr;
}
export async function verifyAuthority(e,io){
 validateInvocation(e);
 if((await io.git(['rev-parse','HEAD'])).trim()!==e.EXPECTED_SHA)refuse('checkout');
 if((await io.git(['merge-base',TARGET.integrationSource,e.EXPECTED_SHA])).trim()!==TARGET.integrationSource)refuse('source_ancestry');
 const diff=(await io.git(['diff','--name-only',TARGET.integrationSource,e.EXPECTED_SHA])).trim().split('\n').filter(Boolean);
 if(!diff.includes('release/production.json')||diff.some(p=>p!=='release/production.json'&&!OPERATION_FILES.includes(p)))refuse('unrelated_source_drift');
 const manifest=JSON.parse(await io.git(['show',e.EXPECTED_SHA+':release/production.json']));
 const parent=(await io.git(['rev-parse',e.EXPECTED_SHA+'^1'])).trim();
 if(manifest.schema!==1||manifest.release!=='production'||manifest.sequence!==TARGET.sequence||manifest.sourceSha!==parent||
 (await io.git(['log','--first-parent','-1','--format=%H','--','release/production.json'])).trim()!==e.EXPECTED_SHA)refuse('release_manifest');
 if((await io.gh('/branches/main')).commit.sha!==e.EXPECTED_SHA)refuse('main_drift');
 const sourcePr=await reviewedPr(io,TARGET.source);if(sourcePr.number!==TARGET.sourcePr)refuse('source_pr');
 const integrationPr=await reviewedPr(io,TARGET.integrationSource);if(integrationPr.number!==TARGET.integrationPr)refuse('integration_pr');
 const operationPr=await reviewedPr(io,parent),releasePr=await reviewedPr(io,e.EXPECTED_SHA);
 const operationFiles=await io.gh('/pulls/'+operationPr.number+'/files?per_page=100');
 if(operationFiles.length!==OPERATION_FILES.length||operationFiles.some(f=>!OPERATION_FILES.includes(f.filename)||!['added','modified'].includes(f.status)))refuse('operation_scope');
 const opRuns=(await io.gh('/actions/runs?head_sha='+operationPr.head.sha+'&per_page=100')).workflow_runs;
 if(!opRuns.some(r=>r.path==='.github/workflows/registration-legal-production-migration.yml'&&r.event==='pull_request'&&r.head_sha===operationPr.head.sha&&r.status==='completed'&&r.conclusion==='success'))refuse('operation_qualification');
 const runs=(await io.gh('/actions/runs?head_sha='+e.EXPECTED_SHA+'&per_page=100')).workflow_runs;
 for(const path of ['.github/workflows/main-governance-guard.yml','.github/workflows/recovery-ci.yml'])
  if(!runs.some(r=>r.path===path&&r.head_sha===e.EXPECTED_SHA&&r.status==='completed'&&r.conclusion==='success'))refuse('main_qualification');
 const seal=runs.find(r=>r.path==='.github/workflows/bf07-seal.yml'&&r.head_sha===e.EXPECTED_SHA&&r.head_branch==='main'&&r.event==='push'&&r.status==='completed'&&r.conclusion==='success');
 if(!seal)refuse('release_seal');
 const artifacts=(await io.gh('/actions/runs/'+seal.id+'/artifacts')).artifacts;
 const artifact=artifacts.find(a=>a.name==='bf07-sealed-'+e.EXPECTED_SHA&&!a.expired&&/^sha256:[a-f0-9]{64}$/.test(a.digest||'')&&Date.parse(a.expires_at)>Date.now());
 if(!artifact)refuse('release_artifact');
 const approval=await io.gh('/issues/comments/'+e.APPROVAL_COMMENT_ID);
 if(approval.user?.login!=='thusico'||approval.issue_url!=='https://api.github.com/repos/'+TARGET.repo+'/issues/2735'||String(approval.body||'').replace(/\r\n/g,'\n').trim()!==approvalText(e.EXPECTED_SHA))refuse('independent_operational_approval');
 const approvals=(await io.gh('/actions/runs/'+e.GITHUB_RUN_ID+'/approvals')).filter(a=>a.user?.login==='thusico'&&a.environments?.some(x=>x.name==='production'));
 if(!approvals.length||approvals.some(a=>a.state!=='approved'))refuse('protected_environment_approval');
 return {sourcePr:sourcePr.number,operationPr:operationPr.number,releasePr:releasePr.number,sealRun:seal.id,artifact:artifact.id,approval:Number(e.APPROVAL_COMMENT_ID)};
}
export async function runMigration(e,io){
 const authority=await verifyAuthority(e,io),sql=await io.readSql();if(hash(sql)!==FILE.sha)refuse('sql_checksum');
 const expected=JSON.stringify(canonical(expectedSchema(sql)));
 const runtime=async()=>{
  const v=await io.version();if(v.ok!==true||v.releaseSequence!==686||v.sourceSha!==TARGET.baselineSource||v.runtimeEntry!=='release-governance-entry')refuse('live_release');
  const w=await io.worker();if(w.active.length!==1||w.active[0].version_id!==TARGET.baselineVersion||w.active[0].percentage!==100||w.latest!==TARGET.baselineVersion)refuse('worker_drift');
  const one=name=>{const found=w.bindings.filter(b=>b.name===name);if(found.length!==1)refuse('binding_duplicate_or_missing');return found[0]};
  const wanted={APP_ENV:'production',THEBE_GENERAL_AI_ENABLED:'true',THEBE_GENERAL_AI_RESEARCH_ENABLED:'true',THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:'true',THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD:'10000000',THEBE_GENERAL_AI_MODEL:'gpt-4.1-mini-2025-04-14',THEBE_GENERAL_AI_RESEARCH_PROVIDER:'openai'};
  for(const [name,value] of Object.entries(wanted)){const b=one(name);if(b.type!=='plain_text'||b.text!==value)refuse('binding_profile');}
  if(one('DB').id!==TARGET.database)refuse('database_binding');const l=one('GENERAL_AI_RATE_LIMITER');
  if(l.type!=='ratelimit'||String(l.namespace_id)!=='78212735'||l.simple?.limit!==6||l.simple?.period!==60)refuse('limiter');
 };
 const health=async()=>{const q=await io.query('PRAGMA quick_check'),fk=await io.query('PRAGMA foreign_key_check');if(q.length!==1||q[0].quick_check!=='ok'||fk.length)refuse('database_health')};
 const state=async()=>{const rows=await io.query(SCHEMA_QUERY);if(!rows.length)return 'absent';if(JSON.stringify(canonical(rows))===expected)return 'complete';refuse('schema_drift')};
 await runtime();await health();const initial=await state(),bookmark=await io.bookmark();if(!/^[a-z0-9-]{20,200}$/i.test(bookmark||''))refuse('recovery_bookmark');
 const report={operationSha:e.EXPECTED_SHA,pinnedSource:TARGET.source,database:TARGET.database,workerVersion:TARGET.baselineVersion,file:FILE,mode:e.MODE,authority,initialState:initial,recoveryBookmark:bookmark,importAttempted:false,imported:false,workerChanged:false};await io.report(report);
 if(e.MODE==='migrate'&&initial==='absent'){
  await verifyAuthority(e,io);await runtime();await health();if(await state()!=='absent')refuse('concurrent_schema_drift');
  if(hash(await io.readSql())!==FILE.sha)refuse('sql_checksum');
  report.importAttempted=true;await io.report(report);
  await io.executeSqlFile(sql);report.imported=true;await io.report(report);
  if(await state()!=='complete')refuse('migration_postcondition');
 }
 await runtime();await health();report.finalState=await state();
 if(e.MODE==='migrate'){
  if(report.finalState!=='complete')refuse('migration_incomplete');
  const count=await io.query('SELECT count(*) AS n FROM registration_legal_acceptances');if(count.length!==1||Number(count[0].n)!==0)refuse('unexpected_consent_rows');
 }
 report.verified=true;await io.report(report);return report;
}
async function main(){
 const e=process.env;validateInvocation(e);const exec=promisify(rawExecFile),root=join(e.RUNNER_TEMP||'/tmp','thebe-registration-consent-migration');await mkdir(root,{recursive:true});
 const gh=async path=>{const r=await fetch('https://api.github.com/repos/'+TARGET.repo+path,{headers:{authorization:'Bearer '+e.GH_TOKEN,accept:'application/vnd.github+json'},redirect:'error',signal:AbortSignal.timeout(30000)});if(!r.ok)refuse('github_api_'+r.status);return r.json()};
 const cf=async(path,body)=>{const r=await fetch('https://api.cloudflare.com/client/v4/accounts/'+TARGET.account+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+e.CLOUDFLARE_API_TOKEN,'content-type':'application/json'},body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(30000)});const v=await r.json();if(!r.ok||v.success!==true)refuse('cloudflare_api_'+r.status);return v.result};
 const database='/d1/database/'+TARGET.database,worker='/workers/scripts/'+TARGET.worker;
 const config=join(root,'wrangler.toml');await writeFile(config,`name = "thebe-registration-consent-approved-migration"\ncompatibility_date = "2026-09-03"\naccount_id = "${TARGET.account}"\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "bw-compliance-os"\ndatabase_id = "${TARGET.database}"\n`,{mode:0o600});
 const io={gh,git:async args=>(await exec('git',args,{maxBuffer:1024*1024})).stdout,
  readSql:async()=>(await exec('git',['show',TARGET.source+':'+FILE.path],{maxBuffer:1024*1024})).stdout,
  query:async sql=>{const rows=await cf(database+'/query',{sql});if(!rows.length||rows.some(x=>!x.success||x.meta?.rows_written))refuse('readonly_query');return rows.flatMap(x=>x.results)},
  bookmark:async()=>(await cf(database+'/time_travel/bookmark')).bookmark,
  worker:async()=>{const d=await cf(worker+'/deployments'),v=await cf(worker+'/versions');const active=d.deployments[0].versions;if(active.length!==1)refuse('worker_drift');const detail=await cf(worker+'/versions/'+active[0].version_id);return {active,latest:v.items[0].id,bindings:detail.resources.bindings}},
  version:async()=>{const r=await fetch('https://thebedesk.com/api/version',{redirect:'error',signal:AbortSignal.timeout(15000)});if(!r.ok)refuse('version_read');return r.json()},
  executeSqlFile:async sql=>{if(!e.WRANGLER_JS)refuse('wrangler_missing');const file=join(root,'registration-legal-acceptance.sql');await writeFile(file,sql,{mode:0o600});if(!(await exec(process.execPath,[e.WRANGLER_JS,'--version'])).stdout.includes('4.135.0'))refuse('wrangler_version');try{await exec(process.execPath,[e.WRANGLER_JS,'d1','execute','bw-compliance-os','--remote','--file',file,'--config',config,'--yes','--json'],{maxBuffer:1024*1024,timeout:180000})}catch{refuse('file_import_failed_no_automatic_retry')}},
  report:async report=>writeFile(join(root,'report.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600})
 };
 console.log(JSON.stringify(await runMigration(e,io)));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{console.error(error.message?.startsWith('registration_legal_migration_refused:')?error.message:'registration_legal_migration_failed');process.exitCode=1});
