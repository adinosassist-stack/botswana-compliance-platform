// Owner-dispatched protected staging only. Never authorizes its own execution.
// Native D1 API is used for SELECT and recovery metadata only; mutations happen
// solely inside the fixed-purpose Worker version using its single D1 binding.
import {randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {client,verifyActivationReadiness,verifyCurrentDeployment} from './dock-provision-inert-resources.mjs';
import {verifyVoiceServiceAccess,verifyVoiceServiceLifetime} from './run-dock-voice-window.mjs';
import {RELEASE_747_PINS} from './release-747-protected-staging-integration.mjs';
import {DATABASE,ORIGIN,PATH,scopeQuery} from '../cloudflare/src/release-747-bound-cleanup.js';
export const AUTH='AUTHORIZE_RELEASE_747_BOUND_WORKER_CLEANUP_ONCE';
const ACCOUNT='ddd23cab31928a4bb3d4998df9b26d1d', RELEASE='53170188118';
const ROOT='/accounts/'+ACCOUNT, WORKSPACE=ROOT+'/workers/scripts/bw-dock-research-workspace-staging', BACKEND=ROOT+'/workers/scripts/bw-dock-private-ai-staging';
const DB=ROOT+'/d1/database/'+DATABASE;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const need=(ok,msg)=>{if(!ok)throw Error(msg)};
const exactBefore={tenants:1,users:1,memberships:1,sessions:0,app_state:1,ai_monthly_budget:1,ai_budget_reservation:2,ai_usage_journal:2,audit_events:0,dock_staging_identity:1};
const exactAfter=Object.fromEntries(Object.keys(exactBefore).map(k=>[k,k==='dock_staging_identity'?1:0]));
const sameCounts=(a,b)=>a&&Object.keys(a).length===Object.keys(b).length&&Object.entries(b).every(([k,v])=>a[k]===v);
function exactVersion(deployment){const v=deployment?.deployments?.[0]?.versions;need(Array.isArray(v)&&v.length===1&&v[0].percentage===100&&uuid.test(v[0].version_id),'deployment_identity_unverified');return v[0].version_id}
export function cleanupVersionMetadata({deadline,control,team,audience,clientId,sha}){
 need(Number.isSafeInteger(deadline)&&/^[a-f0-9]{64}$/.test(control)&&/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(team)&&/^[a-f0-9]{64}$/.test(audience)&&/^[a-zA-Z0-9_.-]{16,256}$/.test(clientId)&&/^[a-f0-9]{40}$/.test(sha),'invalid_cleanup_metadata');
 const vars={APP_ENV:'staging',CLEANUP_ONLY:'true',CLEANUP_DEADLINE_MS:String(deadline),CLEANUP_ACCESS_TEAM_ORIGIN:team,CLEANUP_ACCESS_AUD:audience,CLEANUP_SERVICE_CLIENT_ID:clientId};
 return {main_module:'cloudflare/src/release-747-bound-cleanup.js',compatibility_date:'2026-09-03',bindings:[{type:'d1',name:'DB',database_id:DATABASE},{type:'secret_text',name:'CLEANUP_CONTROL',text:control},...Object.entries(vars).map(([name,text])=>({type:'plain_text',name,text}))],annotations:{'workers/commit_sha':sha,'workers/message':'Release 747 exact synthetic cleanup only'}};
}
export function verifyCleanupVersion(version,id,metadata){
 const actual=version?.resources?.bindings,expected=metadata.bindings;
 need(version?.id===id&&Array.isArray(actual)&&actual.length===expected.length&&new Set(actual.map(x=>x.name)).size===actual.length,'cleanup_version_bindings_unverified');
 for(const b of expected){const got=actual.find(x=>x.name===b.name);need(got?.type===b.type,'cleanup_version_type_mismatch');
  if(b.type==='d1')need((got.id??got.database_id)===DATABASE,'cleanup_version_database_mismatch');
  if(b.type==='plain_text')need(got.text===b.text,'cleanup_version_variable_mismatch');
 }
 return true;
}
export async function runBoundCleanup({api,writeApi,upload,invoke,assertMain,ready,checkService,sha,team,serviceAuth,now=Date.now,control=randomBytes(32).toString('hex'),recordVersion=()=>{},report=()=>{}}){
 const get=async path=>(await api('GET',path)).result;
 const one=async query=>{const r=(await api('POST',DB+'/query',query)).result;need(r?.length===1&&r[0].success&&r[0].results?.length===1,'cleanup_readback_unverified');return r[0].results[0]};
 const counts=()=>one(scopeQuery());
 async function pins(workspace=RELEASE_747_PINS.workspace){
  for(const [path,pin] of [[WORKSPACE,workspace],[BACKEND,RELEASE_747_PINS.backend]]){verifyCurrentDeployment(await get(path+'/deployments'),pin);const s=await get(path+'/subdomain');need(s?.enabled===false&&s?.previews_enabled===false,'direct_ingress_present')}
 }
 await assertMain();
 need(now()>Date.parse('2027-01-01T17:14:53.721Z')+45000,'window_drain_required');
 const baseline=await ready();
 need(baseline?.databaseId===DATABASE&&baseline.rollbackVersions?.workspace===RELEASE_747_PINS.workspace&&baseline.rollbackVersions?.backend===RELEASE_747_PINS.backend,'cleanup_readiness_scope');
 await pins();
 const marker=await one({sql:'SELECT database_id,environment FROM dock_staging_identity WHERE id=1'});
 need(marker.database_id===DATABASE&&marker.environment==='dock-hosted-staging','cleanup_database_identity');
 need(sameCounts(await counts(),exactBefore),'exact_nine_records_required');
 const bookmark=(await get(DB+'/time_travel/bookmark'))?.bookmark;
 need(typeof bookmark==='string'&&bookmark.length>0,'recovery_bookmark_required');
 // Validate the already-approved Access policy, credential lifetime and origin
 // before creating any temporary Worker version. The backend never moves.
 const deadline=now()+180000;
 await checkService(deadline);
 const metadata=cleanupVersionMetadata({deadline,control,team,audience:baseline.accessAudience,clientId:serviceAuth.clientId,sha});
 await assertMain();await pins();
 const id=await upload(metadata);need(uuid.test(id??'')&&id!==RELEASE_747_PINS.workspace,'cleanup_upload_unverified');
 verifyCleanupVersion(await get(WORKSPACE+'/versions/'+id),id,metadata);
 await recordVersion({sha,version:id});
 await assertMain();await pins();need(deadline-now()>=60000,'cleanup_window_too_short');
 let attempted=false,result,primary,rollback=false;
 try{
  attempted=true; // lost deploy response is ambiguous: always read back/restore
  await writeApi('POST',WORKSPACE+'/deployments',{strategy:'percentage',versions:[{version_id:id,percentage:100}]});
  await pins(id);await assertMain();need(deadline-now()>=15000,'cleanup_window_too_short');
  result=await invoke(control); // exactly ONE request; never retry ambiguous deletion
  need(result?.removed===9&&result.residual===0&&result.unrelatedUnchanged===true,'cleanup_receipt_unverified');
  need(sameCounts(await counts(),exactAfter),'cleanup_residue_remaining');
 }catch(e){primary=e}
 finally{
  if(attempted){try{
   const current=exactVersion(await get(WORKSPACE+'/deployments'));
   // Never overwrite an unrelated/externally changed deployment.
   need(current===id||current===RELEASE_747_PINS.workspace,'cleanup_rollback_scope_changed');
   if(current===id)await writeApi('POST',WORKSPACE+'/deployments',{strategy:'percentage',versions:[{version_id:RELEASE_747_PINS.workspace,percentage:100}]});
   await pins();await ready();rollback=true;
  }catch{report({phase:'cleanup_rollback_unverified'})}}
 }
 need(rollback,'cleanup_rollback_unverified');
 if(primary)throw Error('cleanup_result_requires_read_only_reconciliation');
 need(sameCounts(await counts(),exactAfter),'cleanup_final_readback_unverified');
 return {run:Number(RELEASE),removed:9,residual:0,unrelatedUnchanged:true,stagingRollbackVerified:true,providerRequests:0,temporaryWorkspaceVersion:true,backendDeployments:0};
}
function runtimeInputs(env){
 need(env.GITHUB_REPOSITORY==='adinosassist-stack/botswana-compliance-platform'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_ACTOR==='adinosassist-stack'&&env.GITHUB_TRIGGERING_ACTOR===env.GITHUB_ACTOR&&env.GITHUB_RUN_ATTEMPT==='1'&&env.AUTHORIZATION===AUTH&&/^[a-f0-9]{40}$/.test(env.EXPECTED_SHA??'')&&env.GITHUB_SHA===env.EXPECTED_SHA,'protected_cleanup_authorization_required');
 need(env.CLOUDFLARE_ACCOUNT_ID===ACCOUNT&&env.CLOUDFLARE_API_TOKEN&&env.DOCK_WORKER_WRITE_TOKEN&&env.CLOUDFLARE_API_TOKEN!==env.DOCK_WORKER_WRITE_TOKEN&&env.GH_TOKEN,'distinct_read_and_worker_credentials_required');
 const serviceAuth={tokenId:env.DOCK_RESEARCH_SERVICE_TOKEN_ID,clientId:env.DOCK_RESEARCH_SERVICE_CLIENT_ID,clientSecret:env.DOCK_RESEARCH_SERVICE_CLIENT_SECRET};
 need(uuid.test(serviceAuth.tokenId??'')&&[serviceAuth.clientId,serviceAuth.clientSecret].every(x=>/^[a-zA-Z0-9_.-]{16,256}$/.test(x??'')),'service_credentials_required');
 const emails=(env.DOCK_STAGING_TESTER_EMAILS??'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
 need(emails.length>=1&&emails.length<=5&&new Set(emails).size===emails.length,'tester_allowlist_required');
 return {serviceAuth,emails};
}
// Independent always-run recovery step covers runner-process interruption.
// No retry of the cleanup request. Restore only our exact recorded version.
export async function restoreRecordedVersion({api,writeApi,record,sha}){
 need(record?.sha===sha&&uuid.test(record?.version??'')&&record.version!==RELEASE_747_PINS.workspace,'cleanup_recovery_record_invalid');
 const get=async path=>(await api('GET',path)).result;
 const current=exactVersion(await get(WORKSPACE+'/deployments'));
 need(current===record.version||current===RELEASE_747_PINS.workspace,'cleanup_rollback_scope_changed');
 if(current===record.version){
  const candidate=await get(WORKSPACE+'/versions/'+record.version);
  need(candidate?.id===record.version&&candidate.resources?.bindings?.filter(b=>b.type==='d1').length===1&&
   candidate.resources.bindings.some(b=>b.type==='d1'&&b.name==='DB'&&(b.id??b.database_id)===DATABASE)&&
   candidate.resources.bindings.some(b=>b.type==='plain_text'&&b.name==='CLEANUP_ONLY'&&b.text==='true'),'cleanup_recovery_version_scope');
  await writeApi('POST',WORKSPACE+'/deployments',{strategy:'percentage',versions:[{version_id:RELEASE_747_PINS.workspace,percentage:100}]});
 }
 for(const [path,pin] of [[WORKSPACE,RELEASE_747_PINS.workspace],[BACKEND,RELEASE_747_PINS.backend]]){verifyCurrentDeployment(await get(path+'/deployments'),pin);const sub=await get(path+'/subdomain');need(sub?.enabled===false&&sub?.previews_enabled===false,'direct_ingress_present')}
 return true;
}
async function main(env){
 // The marker contains only exact commit/version IDs, never credentials.
 const recordPath=env.CLEANUP_VERSION_PATH;
 need(typeof recordPath==='string'&&recordPath.endsWith('/release-747-bound-cleanup-version.json'),'cleanup_recovery_record_path');
 if(process.argv[2]==='--restore-only'&&!existsSync(recordPath))return;
 const {serviceAuth,emails}=runtimeInputs(env), api=client(env.CLOUDFLARE_API_TOKEN),writeApi=client(env.DOCK_WORKER_WRITE_TOKEN);
 if(process.argv[2]==='--restore-only'){
  await restoreRecordedVersion({api,writeApi,record:JSON.parse(readFileSync(recordPath,'utf8')),sha:env.EXPECTED_SHA});
  console.log(JSON.stringify({phase:'cleanup_always_rollback_verified'}));return;
 }
 const assertMain=async()=>{const r=await fetch('https://api.github.com/repos/adinosassist-stack/botswana-compliance-platform/git/ref/heads/main',{headers:{Authorization:'Bearer '+env.GH_TOKEN},redirect:'error',signal:AbortSignal.timeout(10000)});need(r.ok&&(await r.json()).object?.sha===env.EXPECTED_SHA,'protected_main_moved')};
 const ready=()=>verifyActivationReadiness({api,emails,expectedVersion:RELEASE_747_PINS.workspace,expectedBackendVersion:RELEASE_747_PINS.backend,serviceTokenId:serviceAuth.tokenId,includeAccessAudience:true});
 const upload=async metadata=>{
  const form=new FormData();form.append('metadata',new Blob([JSON.stringify(metadata)],{type:'application/json'}));
  for(const path of ['cloudflare/src/release-747-bound-cleanup.js','server/quotation-commercial-staging-gateway.mjs'])form.append(path,new Blob([readFileSync(path)],{type:'application/javascript+module'}),path);
  const r=await fetch('https://api.cloudflare.com/client/v4'+WORKSPACE+'/versions',{method:'POST',headers:{Authorization:'Bearer '+env.DOCK_WORKER_WRITE_TOKEN},body:form,redirect:'error',signal:AbortSignal.timeout(30000)});
  const body=await r.json().catch(()=>null);need(r.ok&&body?.success===true,'cleanup_version_upload_failed');return body.result?.id;
 };
 const invoke=async control=>{
  const r=await fetch(ORIGIN+PATH,{method:'POST',headers:{origin:ORIGIN,'x-release-747-cleanup':control,'CF-Access-Client-Id':serviceAuth.clientId,'CF-Access-Client-Secret':serviceAuth.clientSecret},redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(15000)});
  need(r.status===200,'cleanup_worker_request_unverified');return r.json();
 };
 const checkService=async deadline=>{await verifyVoiceServiceLifetime({api,serviceAuth,deadline});await verifyVoiceServiceAccess({serviceAuth})};
 const receipt=await runBoundCleanup({api,writeApi,upload,invoke,assertMain,ready,checkService,sha:env.EXPECTED_SHA,team:env.DOCK_ACCESS_TEAM_ORIGIN,serviceAuth,recordVersion:record=>writeFileSync(recordPath,JSON.stringify(record),{mode:0o600,flag:'wx'}),report:e=>console.log(JSON.stringify(e))});
 console.log(JSON.stringify(receipt));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main(process.env).catch(e=>{console.error('Release 747 bound cleanup failed:',/^[a-z0-9_]+$/.test(e.message)?e.message:'unverified_error');process.exitCode=1});
