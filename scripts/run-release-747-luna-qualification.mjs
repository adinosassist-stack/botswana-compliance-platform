// One protected Luna staging qualification; never deploy production or repeat provider calls.
import {randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync,unlinkSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {client,verifyActivationReadiness} from './dock-provision-inert-resources.mjs';
import {verifyVoiceServiceAccess,verifyVoiceServiceLifetime} from './run-dock-voice-window.mjs';
import {RELEASE_747_PINS} from './release-747-protected-staging-integration.mjs';
const AUTH='AUTHORIZE_RELEASE_747_LUNA_QUALIFICATION_ONCE',CANDIDATE='8a569bd95110582065bc71c70162fb3a45ae88fa';
const ACCOUNT='ddd23cab31928a4bb3d4998df9b26d1d',DB='c63255cf-c589-4f6b-99c7-2d2e437566b5';
const ROOT='/accounts/'+ACCOUNT,WORKSPACE=ROOT+'/workers/scripts/bw-dock-research-workspace-staging',BACKEND=ROOT+'/workers/scripts/bw-dock-private-ai-staging',PROD=ROOT+'/workers/scripts/bw-compliance-os';
const ORIGIN='https://dock-staging.thebedesk.com',PATH='/dock-staging/release-747-luna';
const STEPS=['migrate','ready','chat','research'];
const need=(ok,code)=>{if(!ok)throw Error(code)};
const hex=(v,n=64)=>typeof v==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const env=process.env,recordPath=env.RUNNER_TEMP?env.RUNNER_TEMP+'/release-747-luna-qualification.json':null;
need(env.GITHUB_REPOSITORY==='adinosassist-stack/botswana-compliance-platform'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_ACTOR==='adinosassist-stack'&&env.GITHUB_TRIGGERING_ACTOR===env.GITHUB_ACTOR&&env.GITHUB_RUN_ATTEMPT==='1'&&env.AUTHORIZATION===AUTH&&hex(env.EXPECTED_SHA,40)&&env.GITHUB_SHA===env.EXPECTED_SHA,'protected_luna_authorization');
need(env.CLOUDFLARE_ACCOUNT_ID===ACCOUNT&&env.CLOUDFLARE_API_TOKEN&&env.DOCK_WORKER_WRITE_TOKEN&&env.CLOUDFLARE_API_TOKEN!==env.DOCK_WORKER_WRITE_TOKEN&&env.GH_TOKEN&&recordPath,'existing_scoped_credentials_required');
const serviceAuth={tokenId:env.DOCK_RESEARCH_SERVICE_TOKEN_ID,clientId:env.DOCK_RESEARCH_SERVICE_CLIENT_ID,clientSecret:env.DOCK_RESEARCH_SERVICE_CLIENT_SECRET};
need(uuid(serviceAuth.tokenId)&&[serviceAuth.clientId,serviceAuth.clientSecret].every(x=>typeof x==='string'&&/^[A-Za-z0-9_.-]{16,256}$/.test(x)),'service_identity');
const emails=(env.DOCK_STAGING_TESTER_EMAILS??'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
need(emails.length>=1&&emails.length<=5&&new Set(emails).size===emails.length,'existing_access_allowlist_required');
const api=client(env.CLOUDFLARE_API_TOKEN),writeApi=client(env.DOCK_WORKER_WRITE_TOKEN);
const get=async p=>(await api('GET',p)).result;
const active=async p=>{const vs=(await get(p+'/deployments'))?.deployments?.[0]?.versions;need(vs?.length===1&&vs[0].percentage===100&&uuid(vs[0].version_id),'deployment_identity');return vs[0].version_id};
const assertMain=async()=>{const r=await fetch('https://api.github.com/repos/'+env.GITHUB_REPOSITORY+'/git/ref/heads/main',{headers:{Authorization:'Bearer '+env.GH_TOKEN},redirect:'error',signal:AbortSignal.timeout(10000)});need(r.ok&&(await r.json()).object?.sha===env.EXPECTED_SHA,'protected_main_moved')};
const ready=()=>verifyActivationReadiness({api,emails,expectedVersion:RELEASE_747_PINS.workspace,expectedBackendVersion:RELEASE_747_PINS.backend,serviceTokenId:serviceAuth.tokenId,includeAccessAudience:true});
async function pins(workspace=RELEASE_747_PINS.workspace,backend=RELEASE_747_PINS.backend){
 for(const [p,v] of [[WORKSPACE,workspace],[BACKEND,backend]]){need(await active(p)===v,'unexpected_staging_version');const s=await get(p+'/subdomain');need(s?.enabled===false&&s?.previews_enabled===false,'public_ingress_present')}
}
async function preflight(){
 await assertMain();await pins();const a=await ready();need(a.databaseId===DB&&hex(a.accessAudience),'private_staging_identity');
 const settings=await get(BACKEND+'/settings');const bs=settings?.bindings??[];
 need(['DB','AI_BUDGET_DB'].every(n=>bs.some(b=>b.type==='d1'&&b.name===n&&(b.id??b.database_id)===DB))&&bs.some(b=>b.name==='OPENAI_API_KEY'&&b.type==='secret_text')&&bs.some(b=>b.name==='GENERAL_AI_RATE_LIMITER'&&b.type==='ratelimit'&&String(b.namespace_id)==='78212079'&&b.simple?.limit===3&&b.simple?.period===60),'existing_backend_binding_scope');
 need(typeof env.DOCK_RESEARCH_OPENAI_KEY==='string'&&env.DOCK_RESEARCH_OPENAI_KEY.length>20,'existing_staging_provider_credential_unavailable');
 const x=(await api('POST',ROOT+'/d1/database/'+DB+'/query',{sql:"SELECT database_id,environment,(SELECT count(*) FROM sqlite_schema WHERE name LIKE 'general_ai_global_%') ledger,(SELECT count(*) FROM sessions WHERE expires_at>CURRENT_TIMESTAMP) active,(SELECT count(*) FROM users WHERE email NOT LIKE '%@%.invalid') real_users FROM dock_staging_identity WHERE id=1"})).result?.[0]?.results;
 need(x?.length===1&&x[0].database_id===DB&&x[0].environment==='dock-hosted-staging'&&x[0].ledger===0&&x[0].active===0&&x[0].real_users===0,'stage_not_clean_or_prior_migration');
 const bookmark=(await get(ROOT+'/d1/database/'+DB+'/time_travel/bookmark'))?.bookmark;need(typeof bookmark==='string'&&bookmark.length>0,'recovery_bookmark_required');
 const production=await active(PROD);return {aud:a.accessAudience,production};
}
function bindings(role,r,includeSecrets=false){
 const vars={APP_ENV:'staging',LUNA_ONLY:'true',LUNA_NONCE:r.nonce,LUNA_DEADLINE:String(r.deadline)};
 if(role==='workspace')Object.assign(vars,{LUNA_ACCESS_TEAM_ORIGIN:env.DOCK_ACCESS_TEAM_ORIGIN,LUNA_ACCESS_AUD:r.aud,LUNA_SERVICE_CLIENT_ID:serviceAuth.clientId});
 else Object.assign(vars,{THEBE_GENERAL_AI_ENABLED:'false',THEBE_GENERAL_AI_RESEARCH_ENABLED:'false'});
 const b=[{type:'secret_text',name:'LUNA_CONTROL',...(includeSecrets?{text:r.control}:{})},...Object.entries(vars).map(([name,text])=>({type:'plain_text',name,text}))];
 if(role==='workspace')b.push({type:'service',name:'STAGING_AI',service:'bw-dock-private-ai-staging'});
 else b.push({type:'d1',name:'DB',database_id:DB},{type:'d1',name:'AI_BUDGET_DB',database_id:DB},{type:'secret_text',name:'OPENAI_API_KEY',...(includeSecrets?{text:env.DOCK_RESEARCH_OPENAI_KEY}:{})},{type:'ratelimit',name:'GENERAL_AI_RATE_LIMITER',namespace_id:'78212079',simple:{limit:3,period:60}});
 return b;
}
function versionScope(role,version,id,r){
 const bs=version?.resources?.bindings,expected=bindings(role,r);
 need(version?.id===id&&Array.isArray(bs)&&bs.length===expected.length&&new Set(bs.map(b=>b.name)).size===bs.length,'version_binding_inventory');
 for(const e of expected){const b=bs.find(x=>x.name===e.name);need(b?.type===e.type,'version_binding_type');
 if(e.type==='plain_text')need(b.text===e.text,'version_setting');if(e.type==='d1')need((b.id??b.database_id)===DB,'version_database');if(e.type==='service')need(b.service===e.service,'version_service');if(e.type==='ratelimit')need(String(b.namespace_id)===e.namespace_id&&b.simple?.limit===3&&b.simple?.period===60,'version_limiter')}
}
async function upload(role,r){
 const p=role==='workspace'?WORKSPACE:BACKEND,file=role==='workspace'?'luna-gateway.mjs':'luna-backend.mjs';
 const meta={main_module:file,compatibility_date:'2026-09-03',bindings:bindings(role,r,true),annotations:{'workers/commit_sha':env.EXPECTED_SHA,'workers/message':'One protected Luna successor qualification ('+role+')'}};
 await assertMain();await pins();const form=new FormData();form.append('metadata',new Blob([JSON.stringify(meta)],{type:'application/json'}));form.append(file,new Blob([readFileSync(env.RUNNER_TEMP+'/'+file)],{type:'application/javascript+module'}),file);
 const x=await fetch('https://api.cloudflare.com/client/v4'+p+'/versions',{method:'POST',headers:{Authorization:'Bearer '+env.DOCK_WORKER_WRITE_TOKEN},body:form,redirect:'error',signal:AbortSignal.timeout(30000)});
 const out=await x.json().catch(()=>null);need(x.ok&&out?.success===true&&uuid(out.result?.id),'version_upload_failed');const id=out.result.id;versionScope(role,await get(p+'/versions/'+id),id,r);return id;
}
const save=r=>writeFileSync(recordPath,JSON.stringify(r),{mode:0o600});
function validate(r){need(r?.sha===env.EXPECTED_SHA&&uuid(r.workspace)&&uuid(r.backend)&&r.workspace!==RELEASE_747_PINS.workspace&&r.backend!==RELEASE_747_PINS.backend&&hex(r.nonce,32)&&hex(r.control)&&hex(r.aud)&&uuid(r.production)&&Number.isSafeInteger(r.deadline),'recovery_record');return r}
async function deploy(p,id){await writeApi('POST',p+'/deployments',{strategy:'percentage',versions:[{version_id:id,percentage:100}]})}
async function invoke(r,action){
 const x=await fetch(ORIGIN+PATH,{method:'POST',headers:{origin:ORIGIN,'content-type':'application/json','x-luna-control':r.control,'CF-Access-Client-Id':serviceAuth.clientId,'CF-Access-Client-Secret':serviceAuth.clientSecret},body:JSON.stringify({action,...(r.baseline?{baseline:r.baseline}:{})}),redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(28000)});
 const body=await x.json().catch(()=>null);if(x.status!==200)throw Error('luna_'+action+'_'+(typeof body?.error==='string'&&/^[a-z0-9_]+$/.test(body.error)?body.error:'http_'+x.status));return body;
}
async function cleanup(r){
 if(!r.baseline)return {residualAccounts:0,unrelatedUnchanged:true,schemaQualified:false,completed:false,notStarted:true};
 need(hex(r.baseline),'cleanup_baseline_scope');await pins(r.workspace,r.backend);
 const delay=r.deadline-Date.now()+500;if(delay>0)await sleep(delay);need(Date.now()<r.deadline+95000,'cleanup_window_expired');
 let c;try{c=await invoke(r,'cleanup')}catch(e){const x=await invoke(r,'verify').catch(()=>null);if(x?.residualAccounts===0&&x.unrelatedUnchanged===true)return {...x,completed:r.allProviderSteps===true};throw e}
 const v=await invoke(r,'verify');need(v.residualAccounts===0&&v.unrelatedUnchanged===true,'cleanup_receipt');
 return {...v,completed:c.completed===true};
}
async function restore(r){
 validate(r);const w=await active(WORKSPACE),b=await active(BACKEND);need([r.workspace,RELEASE_747_PINS.workspace].includes(w)&&[r.backend,RELEASE_747_PINS.backend].includes(b),'unrelated_deployment_change');
 // Restore backend before workspace; never open the normal workspace onto temporary provider code.
 if(b===r.backend){versionScope('backend',await get(BACKEND+'/versions/'+b),b,r);await deploy(BACKEND,RELEASE_747_PINS.backend)}
 if(w===r.workspace){versionScope('workspace',await get(WORKSPACE+'/versions/'+w),w,r);await deploy(WORKSPACE,RELEASE_747_PINS.workspace)}
 await pins();await ready();need(await active(PROD)===r.production,'production_changed_externally');console.log(JSON.stringify({phase:'luna_original_staging_versions_restored',productionChanged:false}));
}
async function execute(){
 const p=await preflight(),deadline=Date.now()+270000;
 await verifyVoiceServiceLifetime({api,serviceAuth,deadline});await verifyVoiceServiceAccess({serviceAuth});
 const r={sha:env.EXPECTED_SHA,aud:p.aud,production:p.production,deadline,nonce:randomBytes(16).toString('hex'),control:randomBytes(32).toString('hex')};
 r.backend=await upload('backend',r);r.workspace=await upload('workspace',r);validate(r);save(r);
 let failure,receipt,allPassed=false,attempted=false;
 try{
  await assertMain();await pins();need(deadline-Date.now()>170000,'window_too_short');attempted=true;
  // Shut the staged workspace admission before moving the private AI backend.
  await deploy(WORKSPACE,r.workspace);await pins(r.workspace,RELEASE_747_PINS.backend);
  await sleep(22000); // drain longer than the reviewed 18s provider deadline
  await deploy(BACKEND,r.backend);await pins(r.workspace,r.backend);
  need(deadline-Date.now()>90000,'remaining_window_too_short');
  const pre=await invoke(r,'inspect');need(hex(pre.baseline),'snapshot_receipt');r.baseline=pre.baseline;save(r);
  for(const step of STEPS){need(Date.now()<deadline-25000,'execution_window_expiring');const x=await invoke(r,step);
   if(step==='migrate')need(x.migrated===true&&x.statements===30,'migration_receipt');else if(step==='ready')need(x.ready===true,'ledger_ready_receipt');
   else need(x.passed===true&&x.model==='gpt-6-luna'&&x.ledger?.valid===true&&x.ledger.reservations===(step==='chat'?1:2)&&x.ledger.settlements===(step==='chat'?1:2)&&x.ledger.reservedMaximumMicroUsd<=(step==='chat'?100000:200000)&&(step!=='research'||x.officialCitation===true&&x.ledger.meteredSearches===1),'provider_receipt');
   console.log(JSON.stringify({phase:step,passed:true,...(x.ledger?{ledger:x.ledger,citations:x.citations,model:x.model}:{})}));
  }
  allPassed=true;r.allProviderSteps=true;save(r);
 }catch(e){failure=e}
 finally{
  if(attempted){try{if(await active(WORKSPACE)===r.workspace&&await active(BACKEND)===r.backend)receipt=await cleanup(r);else need(!r.baseline,'ambiguous_staging_scope');r.cleanupVerified=!!receipt;save(r)}catch(e){failure??=e;console.log(JSON.stringify({phase:'luna_cleanup_unverified'}))}
   try{await restore(r)}catch(e){failure??=e;console.log(JSON.stringify({phase:'luna_rollback_unverified'}))}
  }
 }
 if(failure)throw failure;
 need(allPassed&&receipt?.completed&&receipt.residualAccounts===0&&receipt.unrelatedUnchanged&&receipt.schemaQualified&&receipt.ledger?.reservations===2&&receipt.ledger.settlements===2,'incomplete_provider_qualification');
 console.log(JSON.stringify({candidate:CANDIDATE,model:'gpt-6-luna',provider:'openai',qualification:'synthetic_staging',providerRequests:2,maximumReservationMicroUsd:200000,ledger:receipt.ledger,cleanup:{residualAccounts:0,unrelatedUnchanged:true,accountingRetained:true,schemaQualified:true},rollbackVerified:true,productionChanged:false}));
}
async function recover(){
 if(!existsSync(recordPath))return;const r=validate(JSON.parse(readFileSync(recordPath,'utf8')));let failure;
 if(await active(WORKSPACE)===r.workspace&&await active(BACKEND)===r.backend&&r.baseline&&!r.cleanupVerified){try{await cleanup(r);r.cleanupVerified=true;save(r)}catch(e){failure=e}}
 try{await restore(r)}catch(e){failure??=e}
 if(!r.cleanupVerified&&r.baseline)failure??=Error('luna_requires_scoped_reconciliation');
 if(!failure)unlinkSync(recordPath);else throw failure;
}
(process.argv[2]==='--restore-only'?recover():execute()).catch(e=>{console.error('Luna qualification stopped:',/^[a-zA-Z0-9_]+$/.test(e.message)?e.message:'unverified_failure');process.exitCode=1});
