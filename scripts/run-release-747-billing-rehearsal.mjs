// Execute only via owner-dispatched, independently approved protected environment.
// Existing staging Worker only; no D1 REST writes, no production or billing public route changes.
import {randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync,unlinkSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {client,verifyActivationReadiness,verifyCurrentDeployment} from './dock-provision-inert-resources.mjs';
import {verifyVoiceServiceAccess,verifyVoiceServiceLifetime} from './run-dock-voice-window.mjs';
import {RELEASE_747_PINS} from './release-747-protected-staging-integration.mjs';
const AUTH='AUTHORIZE_RELEASE_747_BILLING_REHEARSAL_ONCE';
const ACCOUNT='ddd23cab31928a4bb3d4998df9b26d1d',DB='9d1b8852-4424-46e9-ba24-cdad5ced215f';
const ROOT='/accounts/'+ACCOUNT,WORKSPACE=ROOT+'/workers/scripts/bw-dock-research-workspace-staging',BACKEND=ROOT+'/workers/scripts/bw-dock-private-ai-staging',BILLING=ROOT+'/workers/scripts/bw-billing-staging';
const BILLING_PIN='a7b5c33e-d8e2-43ab-8f35-9376527d6914',ORIGIN='https://dock-staging.thebedesk.com',PATH='/dock-staging/release-747-billing';
const CANDIDATE='d1cfc3dcc9b359cd89998620e508e38c61536dd0';
const STEPS=['register-customer','register-others','login-customer','login-other','login-admin','trial','trial-expire','checkout','submit','approval-guards','approve','replay','paid-expire','renew-checkout','renew-approve','final-confirm','logout'];
const need=(ok,code)=>{if(!ok)throw Error(code)};
const hex=(v,n=64)=>typeof v==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const env=process.env, recordPath=env.RUNNER_TEMP?env.RUNNER_TEMP+'/release-747-billing-rehearsal.json':null;
need(env.GITHUB_REPOSITORY==='adinosassist-stack/botswana-compliance-platform'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_ACTOR==='adinosassist-stack'&&env.GITHUB_TRIGGERING_ACTOR===env.GITHUB_ACTOR&&env.GITHUB_RUN_ATTEMPT==='1'&&env.AUTHORIZATION===AUTH&&hex(env.EXPECTED_SHA,40)&&env.GITHUB_SHA===env.EXPECTED_SHA,'protected_billing_authorization_required');
need(env.CLOUDFLARE_ACCOUNT_ID===ACCOUNT&&env.CLOUDFLARE_API_TOKEN&&env.DOCK_WORKER_WRITE_TOKEN&&env.CLOUDFLARE_API_TOKEN!==env.DOCK_WORKER_WRITE_TOKEN&&env.GH_TOKEN&&recordPath?.endsWith('/release-747-billing-rehearsal.json'),'scoped_credentials_required');
const serviceAuth={tokenId:env.DOCK_RESEARCH_SERVICE_TOKEN_ID,clientId:env.DOCK_RESEARCH_SERVICE_CLIENT_ID,clientSecret:env.DOCK_RESEARCH_SERVICE_CLIENT_SECRET};
need(uuid(serviceAuth.tokenId)&&[serviceAuth.clientId,serviceAuth.clientSecret].every(x=>typeof x==='string'&&/^[A-Za-z0-9_.-]{16,256}$/.test(x)),'service_credential_required');
const emails=(env.DOCK_STAGING_TESTER_EMAILS??'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
need(emails.length>=1&&emails.length<=5&&new Set(emails).size===emails.length,'existing_access_allowlist_required');
const api=client(env.CLOUDFLARE_API_TOKEN),writeApi=client(env.DOCK_WORKER_WRITE_TOKEN);
const get=async path=>(await api('GET',path)).result;
const exactVersion=async path=>{const vs=(await get(path+'/deployments'))?.deployments?.[0]?.versions;need(vs?.length===1&&vs[0].percentage===100&&uuid(vs[0].version_id),'deployment_identity');return vs[0].version_id};
async function pins(workspace=RELEASE_747_PINS.workspace){
 for(const [path,version] of [[WORKSPACE,workspace],[BACKEND,RELEASE_747_PINS.backend],[BILLING,BILLING_PIN]]){exact(await exactVersion(path),version,'rollback_pin');const sub=await get(path+'/subdomain');need(sub.enabled===false&&sub.previews_enabled===false,'direct_route_present')}
}
const exact=(a,b,msg)=>need(a===b,msg);
const ready=()=>verifyActivationReadiness({api,emails,expectedVersion:RELEASE_747_PINS.workspace,expectedBackendVersion:RELEASE_747_PINS.backend,serviceTokenId:serviceAuth.tokenId,includeAccessAudience:true});
const assertMain=async()=>{const r=await fetch('https://api.github.com/repos/'+env.GITHUB_REPOSITORY+'/git/ref/heads/main',{headers:{Authorization:'Bearer '+env.GH_TOKEN},redirect:'error',signal:AbortSignal.timeout(10000)});need(r.ok&&(await r.json()).object?.sha===env.EXPECTED_SHA,'protected_main_moved')};
async function preflight(){
 await assertMain();await pins();const proof=await ready();need(proof.hostname==='dock-staging.thebedesk.com'&&hex(proof.accessAudience),'private_access_scope');
 const rows=(await api('POST',ROOT+'/d1/database/'+DB+'/query',{sql:"SELECT database_id,environment,(SELECT count(*) FROM sqlite_schema WHERE name IN ('registration_legal_acceptances','registration_legal_acceptances_no_update')) consent FROM billing_staging_identity WHERE id=1"})).result?.[0]?.results;
 need(rows?.length===1&&rows[0].database_id===DB&&rows[0].environment==='billing-staging'&&rows[0].consent===0,'billing_staging_identity_or_schema');
 const bookmark=(await get(ROOT+'/d1/database/'+DB+'/time_travel/bookmark'))?.bookmark;need(typeof bookmark==='string'&&bookmark.length>0,'recovery_bookmark_missing');
 return proof.accessAudience;
}
function metadata(record,aud){
 const team=env.DOCK_ACCESS_TEAM_ORIGIN;need(/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(team)&&hex(aud),'access_configuration');
 const vars={APP_ENV:'staging',BILLING_REHEARSAL_ONLY:'true',BILLING_NONCE:record.nonce,BILLING_DEADLINE:String(record.deadline),BILLING_ACCESS_TEAM_ORIGIN:team,BILLING_ACCESS_AUD:aud,BILLING_SERVICE_CLIENT_ID:serviceAuth.clientId};
 return {main_module:'billing-rehearsal.mjs',compatibility_date:'2026-09-03',bindings:[{type:'d1',name:'DB',database_id:DB},{type:'secret_text',name:'BILLING_CONTROL',text:record.control},...Object.entries(vars).map(([name,text])=>({type:'plain_text',name,text}))],annotations:{'workers/commit_sha':env.EXPECTED_SHA,'workers/message':'Release 747 private billing rehearsal only'}};
}
function versionScope(version,id,record){
 const actual=version?.resources?.bindings;need(version?.id===id&&Array.isArray(actual)&&actual.length===9&&new Set(actual.map(x=>x.name)).size===actual.length,'version_binding_inventory');
 need(actual.filter(x=>x.type==='d1').length===1&&actual.some(x=>x.type==='d1'&&x.name==='DB'&&(x.id??x.database_id)===DB),'version_database_scope');
 need(actual.filter(x=>x.type==='secret_text').length===1&&actual.some(x=>x.type==='secret_text'&&x.name==='BILLING_CONTROL'),'version_secret_scope');
 for(const [name,text] of Object.entries({APP_ENV:'staging',BILLING_REHEARSAL_ONLY:'true',BILLING_NONCE:record.nonce,BILLING_DEADLINE:String(record.deadline),BILLING_ACCESS_TEAM_ORIGIN:env.DOCK_ACCESS_TEAM_ORIGIN,BILLING_ACCESS_AUD:record.aud,BILLING_SERVICE_CLIENT_ID:serviceAuth.clientId}))need(actual.some(b=>b.name===name&&b.type==='plain_text'&&b.text===text),'version_setting_scope');
}
function save(record){writeFileSync(recordPath,JSON.stringify(record),{mode:0o600})}
function valid(record){need(record?.sha===env.EXPECTED_SHA&&uuid(record.version)&&record.version!==RELEASE_747_PINS.workspace&&hex(record.nonce,32)&&hex(record.control)&&hex(record.aud)&&Number.isSafeInteger(record.deadline),'recovery_record_scope');return record}
async function invoke(record,action,sessions={},baseline){
 const r=await fetch(ORIGIN+PATH,{method:'POST',headers:{origin:ORIGIN,'content-type':'application/json','x-release-747-billing':record.control,'CF-Access-Client-Id':serviceAuth.clientId,'CF-Access-Client-Secret':serviceAuth.clientSecret},body:JSON.stringify({action,sessions,baseline}),redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(25000)});
 const body=await r.json().catch(()=>null);if(r.status!==200)throw Error('hosted_'+action.replaceAll('-','_')+'_'+(typeof body?.error==='string'&&/^[a-z0-9_]+$/.test(body.error)?body.error:'http_'+r.status));return body;
}
async function restore(record){
 valid(record);const current=await exactVersion(WORKSPACE);
 need(current===record.version||current===RELEASE_747_PINS.workspace,'unexpected_workspace_change');
 if(current===record.version){versionScope(await get(WORKSPACE+'/versions/'+record.version),record.version,record);await writeApi('POST',WORKSPACE+'/deployments',{strategy:'percentage',versions:[{version_id:RELEASE_747_PINS.workspace,percentage:100}]})}
 await pins();await ready();console.log(JSON.stringify({phase:'billing_workspace_rollback_verified',productionChanged:false}));
}
async function cleanup(record){
 if(!record.baseline)return {residual:0,unrelatedUnchanged:true,schemaRestored:true,completed:false,notStarted:true};
 need(hex(record.baseline),'cleanup_baseline_scope');
 need(await exactVersion(WORKSPACE)===record.version,'cleanup_worker_scope');
 const delay=record.deadline-Date.now()+500;if(delay>0)await sleep(delay);
 need(Date.now()<record.deadline+95000,'cleanup_window_expired');
 let c;try{c=await invoke(record,'cleanup',{},record.baseline)}catch(e){const v=await invoke(record,'verify',{},record.baseline).catch(()=>null);if(v?.residual===0&&v.unrelatedUnchanged===true&&v.schemaRestored===true)return {...v,completed:record.allStepsPassed===true};throw e}
 const v=await invoke(record,'verify',{},record.baseline);
 need(v.residual===0&&v.unrelatedUnchanged===true&&v.schemaRestored===true,'cleanup_receipt');
 return {...v,completed:c.completed===true};
}
async function execute(){
 const aud=await preflight();
 const deadline=Date.now()+240000;
 await verifyVoiceServiceLifetime({api,serviceAuth,deadline});await verifyVoiceServiceAccess({serviceAuth});
 const record={sha:env.EXPECTED_SHA,aud,deadline,nonce:randomBytes(16).toString('hex'),control:randomBytes(32).toString('hex')};
 const form=new FormData();form.append('metadata',new Blob([JSON.stringify(metadata(record,aud))],{type:'application/json'}));form.append('billing-rehearsal.mjs',new Blob([readFileSync(env.RUNNER_TEMP+'/billing-rehearsal.mjs')],{type:'application/javascript+module'}),'billing-rehearsal.mjs');
 await assertMain();await pins();
 const r=await fetch('https://api.cloudflare.com/client/v4'+WORKSPACE+'/versions',{method:'POST',headers:{Authorization:'Bearer '+env.DOCK_WORKER_WRITE_TOKEN},body:form,redirect:'error',signal:AbortSignal.timeout(30000)});const payload=await r.json().catch(()=>null);
 need(r.ok&&payload?.success===true&&uuid(payload.result?.id),'version_upload_failed');record.version=payload.result.id;valid(record);versionScope(await get(WORKSPACE+'/versions/'+record.version),record.version,record);save(record);
 let failure,receipt,allPassed=false,attempted=false;
 try{
  await assertMain();await pins();need(record.deadline-Date.now()>100000,'remaining_window_too_short');attempted=true;
  await writeApi('POST',WORKSPACE+'/deployments',{strategy:'percentage',versions:[{version_id:record.version,percentage:100}]});
  await pins(record.version);
  const pre=await invoke(record,'inspect');need(hex(pre.baseline),'preflight_snapshot');record.baseline=pre.baseline;save(record);
  const start=await invoke(record,'start',{},record.baseline);need(start.started===true,'start_receipt');
  const sessions={};
  for(const step of STEPS){need(Date.now()<record.deadline-25000,'execution_window_expiring');const result=await invoke(record,step,sessions,record.baseline);if(step.startsWith('login-')){const a=step.slice(6);need(result.actor===a&&result.session?.cookie&&result.session?.csrf,'login_receipt');sessions[a]=result.session}console.log(JSON.stringify({phase:step,passed:true}))}
  allPassed=true;record.allStepsPassed=true;save(record);
 }catch(e){failure=e}
 finally{
  if(attempted){try{if(await exactVersion(WORKSPACE)===record.version)receipt=await cleanup(record);else need(!record.baseline&&await exactVersion(WORKSPACE)===RELEASE_747_PINS.workspace,'ambiguous_workspace');record.cleanupVerified=!!receipt;save(record)}catch(e){failure??=e;console.log(JSON.stringify({phase:'billing_cleanup_unverified'}))}
   try{await restore(record)}catch(e){failure??=e;console.log(JSON.stringify({phase:'billing_rollback_unverified'}))}
  }
 }
 if(failure)throw failure;
 need(allPassed&&receipt?.completed&&receipt.residual===0&&receipt.unrelatedUnchanged&&receipt.schemaRestored,'incomplete_billing_acceptance');
 console.log(JSON.stringify({candidate:CANDIDATE,steps:STEPS.length,paidActivation:'synthetic',providerRequests:0,realPayments:0,cleanup:receipt,rollbackVerified:true,productionChanged:false}));
}
async function recover(){
 if(!existsSync(recordPath))return;
 const record=valid(JSON.parse(readFileSync(recordPath,'utf8')));
 const current=await exactVersion(WORKSPACE);
 let failure;
 if(current===record.version&&record.baseline&&!record.cleanupVerified){try{await cleanup(record);record.cleanupVerified=true;save(record)}catch(e){failure=e}}
 try{await restore(record)}catch(e){failure??=e}
 if(!record.cleanupVerified&&record.baseline)failure??=Error('billing_cleanup_requires_reconciliation');
 if(!failure)unlinkSync(recordPath);else throw failure;
}
(process.argv[2]==='--restore-only'?recover():execute()).catch(e=>{console.error('Billing rehearsal stopped:',/^[A-Za-z0-9_]+$/.test(e.message)?e.message:'unverified_failure');process.exitCode=1});
