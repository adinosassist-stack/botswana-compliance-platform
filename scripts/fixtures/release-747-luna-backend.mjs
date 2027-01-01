// Private fixed-action staging controller. Never imported by production.
// The actual reviewed route enforces the shared and per-fixture budgets before network access.
import {handleGeneralAiRoute} from './general-ai-route.js';
import {readDockResearchFixture} from './general-ai-staging-entry.js';
import {generalAiLunaSettlementReady} from './general-ai-shared-budget.js';
import {MIGRATIONS,BASE_SCHEMA,LUNA_SCHEMA} from './release-747-luna-schema.mjs';
export const DATABASE='c63255cf-c589-4f6b-99c7-2d2e437566b5';
export const PRIVATE_URL='https://ai-staging.thebedesk.com/internal/release-747-luna';
export const ORIGIN='https://dock-staging.thebedesk.com';
const need=(ok,code)=>{if(!ok)throw Error(code)};
const enc=new TextEncoder(),hex=(v,n=64)=>typeof v==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(v);
const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(value))),x=>x.toString(16).padStart(2,'0')).join('');
const hmac=async (secret,value)=>Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']),enc.encode(value))),x=>x.toString(16).padStart(2,'0')).join('');
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const first=(db,sql,...args)=>stmt(db,sql,...args).first();
const shapeSql="SELECT type,name,tbl_name,sql FROM sqlite_master WHERE type IN ('table','trigger') AND name NOT LIKE 'sqlite_%' AND name NOT IN ('_cf_KV','_cf_METADATA') ORDER BY type,name";
export function fixtureScope(nonce,control,deadline){
 need(hex(nonce,32)&&hex(control)&&Number.isSafeInteger(deadline),'invalid_scope');const prefix='dock-fixture-'+nonce;
 return {nonce,control,deadline,tenant:prefix+'-tenant',user:prefix+'-user',email:prefix+'@dock.invalid',sessionSecret:control+'|luna-session',token:control+'luna',publicId:prefix+'-luna-session'};
}
async function shape(db,expected){
 const id=await first(db,'SELECT database_id,environment FROM dock_staging_identity WHERE id=1');
 need(id?.database_id===DATABASE&&id.environment==='dock-hosted-staging','database_identity');
 const r=await stmt(db,shapeSql).all();
 need(Array.isArray(r.results)&&await digest(JSON.stringify(r.results.map(x=>[x.type,x.name,x.tbl_name,x.sql])))===expected,'schema_fingerprint');
}
const BASE_TABLES=['tenants','users','memberships','sessions','app_state','audit_events','dock_staging_identity','ai_monthly_budget','ai_budget_reservation','ai_usage_journal'];
async function unrelatedSnapshot(db,c){
 const results=await db.batch(BASE_TABLES.map(t=>{
  if(t==='dock_staging_identity')return stmt(db,'SELECT * FROM '+t+' LIMIT 501');
  const conditions=t==='tenants'?['id<>?',[c.tenant]]:t==='users'?['id<>? AND email<>?',[c.user,c.email]]:['memberships','sessions'].includes(t)?['tenant_id<>? AND user_id<>?',[c.tenant,c.user]]:t==='audit_events'?['tenant_id<>? AND actor_user_id<>?',[c.tenant,c.user]]:['tenant_id<>?',[c.tenant]];
  return stmt(db,'SELECT * FROM '+t+' WHERE '+conditions[0]+' LIMIT 501',...conditions[1]);
 }));
 need(results.length===BASE_TABLES.length&&results.every(r=>r.success&&Array.isArray(r.results)&&r.results.length<=500),'snapshot_unbounded');
 return digest(JSON.stringify(results.map(r=>r.results.map(row=>JSON.stringify(Object.entries(row).sort(([a],[b])=>a.localeCompare(b)))).sort())));
}
async function collision(db,c){
 const r=await first(db,"SELECT (SELECT count(*) FROM tenants WHERE id=?) t,(SELECT count(*) FROM users WHERE id=? OR email=?) u,(SELECT count(*) FROM ai_monthly_budget WHERE tenant_id=?) b,(SELECT count(*) FROM ai_usage_journal WHERE tenant_id=?) j,(SELECT count(*) FROM sessions WHERE expires_at>CURRENT_TIMESTAMP) active,(SELECT count(*) FROM users WHERE email NOT LIKE '%@%.invalid') realUsers",c.tenant,c.user,c.email,c.tenant,c.tenant);
 need(r.t===0&&r.u===0&&r.b===0&&r.j===0&&r.active===0&&r.realUsers===0,'fixture_or_active_session_conflict');
}
async function marker(db,c){
 const r=await first(db,'SELECT version,state_json FROM app_state WHERE tenant_id=?',c.tenant);
 if(!r)return null;let data;try{data=JSON.parse(r.state_json)}catch{}need(data?.run===c.nonce&&hex(data.baseline)&&[1,2,3,4,5].includes(r.version),'marker_scope');return {version:r.version,baseline:data.baseline};
}
async function accountScope(db,c){
 const x=await first(db,"SELECT (SELECT count(*) FROM tenants WHERE id=? AND name='Synthetic Luna qualification') t,(SELECT count(*) FROM users WHERE id=? AND email=?) u,(SELECT count(*) FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active') m,(SELECT count(*) FROM memberships WHERE tenant_id=? OR user_id=?) links,(SELECT count(*) FROM sessions WHERE tenant_id=? OR user_id=?) sessions,(SELECT count(*) FROM audit_events WHERE tenant_id=? OR actor_user_id=?) audits",c.tenant,c.user,c.email,c.tenant,c.user,c.tenant,c.user,c.tenant,c.user,c.tenant,c.user);
 need(x.t===1&&x.u===1&&x.m===1&&x.links===1&&x.sessions===1&&x.audits===0,'fixture_scope_drift');return x;
}
export async function command(env,c,action,baseline){
 const db=env.DB;need(db?.prepare&&db?.batch&&env.AI_BUDGET_DB?.prepare,'binding_required');if(action==='chat'||action==='research'){const budgetIdentity=await first(env.AI_BUDGET_DB,'SELECT database_id,environment FROM dock_staging_identity WHERE id=1');need(budgetIdentity?.database_id===DATABASE&&budgetIdentity.environment==='dock-hosted-staging','budget_binding_identity')}
 if(action==='inspect'){await shape(db,BASE_SCHEMA);await collision(db,c);return {baseline:await unrelatedSnapshot(db,c)}}
 if(action==='migrate'){
  need(hex(baseline),'baseline_required');await shape(db,BASE_SCHEMA);await collision(db,c);need(await unrelatedSnapshot(db,c)===baseline,'baseline_changed');
  // Atomic, exact three migrations, fixture + capped per-tenant budget. No provider call in this command.
  const csrf=await digest(c.control+'|csrf'),hash=await hmac(c.sessionSecret,c.token);
  const guard=stmt(db,"SELECT CASE WHEN (SELECT count(*) FROM sessions WHERE expires_at>CURRENT_TIMESTAMP)=0 AND (SELECT count(*) FROM sqlite_schema WHERE name LIKE 'general_ai_global_%')=0 THEN 1 ELSE json_extract('invalid','$') END AS verified");
  const statements=[guard,...MIGRATIONS.map(q=>stmt(db,q)),
   stmt(db,'INSERT INTO tenants(id,name) VALUES(?,?)',c.tenant,'Synthetic Luna qualification'),
   stmt(db,'INSERT INTO users(id,email,display_name) VALUES(?,?,?)',c.user,c.email,'Synthetic Luna tester'),
   stmt(db,"INSERT INTO memberships(tenant_id,user_id,role,status) VALUES(?,?,'owner','active')",c.tenant,c.user),
   stmt(db,"INSERT INTO sessions(token_hash,public_id,user_id,tenant_id,role,csrf_token,session_generation,expires_at) VALUES(?,?,?,?,'owner',?,0,datetime('now','+10 minutes'))",hash,c.publicId,c.user,c.tenant,csrf),
   stmt(db,'INSERT INTO app_state(tenant_id,version,state_json) VALUES(?,1,?)',c.tenant,JSON.stringify({run:c.nonce,baseline})),
   stmt(db,"INSERT INTO ai_monthly_budget(tenant_id,period,limit_micro_usd,reserved_micro_usd) VALUES(?,strftime('%Y-%m','now'),200000,0)",c.tenant)];
  const out=await db.batch(statements);need(out.length===statements.length&&out.every(r=>r.success),'migration_receipt');
  return {migrated:true,statements:MIGRATIONS.length};
 }
 if(action==='ready'){await shape(db,LUNA_SCHEMA);const m=await marker(db,c);need(m?.version===1&&m.baseline===baseline&&await generalAiLunaSettlementReady({...env,THEBE_GENERAL_AI_MODEL:'gpt-6-luna'}),'ledger_not_ready');await accountScope(db,c);return {ready:true}}
 if(action==='chat'||action==='research'){
  await shape(db,LUNA_SCHEMA);const m=await marker(db,c),before=action==='chat'?1:3,claimed=before+1,finished=before+2;need(m?.version===before&&m.baseline===baseline,'step_order');
  await accountScope(db,c);
  const counts=await first(db,"SELECT (SELECT count(*) FROM general_ai_global_reservation) global_count,(SELECT count(*) FROM ai_budget_reservation WHERE tenant_id=?) tenant_count,(SELECT count(*) FROM general_ai_global_luna_settlement) settled",c.tenant);
  const expected=action==='chat'?0:1;need(counts.global_count===expected&&counts.tenant_count===expected&&counts.settled===expected,'unexpected_prior_charge');
  const claim=await stmt(db,'UPDATE app_state SET version=? WHERE tenant_id=? AND version=?',claimed,c.tenant,before).run();need(claim.meta.changes===1,'step_claim');
  const csrf=await digest(c.control+'|csrf');
  const request=new Request(ORIGIN+'/api/ai/general',{method:'POST',headers:{origin:ORIGIN,'content-type':'application/json','x-csrf-token':csrf,cookie:'__Host-bw_session='+c.token},body:JSON.stringify({question:action==='chat'?'What is 7 times 8? Reply with the number and one short explanation.':'Search the web for the Bank of Botswana official website and identify its latest press release title and date. Cite an official source link.'})});
  // Actual staging cookie query and exact reviewed route; only these two fixed prompts are admitted.
  const e={...env,APP_ENV:'staging',PUBLIC_ORIGIN:ORIGIN,PUBLIC_APP_URL:ORIGIN,SESSION_SECRET:c.sessionSecret,
   DOCK_RESEARCH_FIXTURE_USER_ID:c.user,DOCK_RESEARCH_FIXTURE_TENANT_ID:c.tenant,
   THEBE_GENERAL_AI_ENABLED:'true',THEBE_GENERAL_AI_RESEARCH_ENABLED:'true',THEBE_GENERAL_AI_MODEL:'gpt-6-luna',THEBE_GENERAL_AI_LUNA_PROFILE_ENABLED:'true',
   THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:'true',THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD:'10000000',THEBE_GENERAL_AI_MODEL_PROVIDER:'openai',
   THEBE_GENERAL_AI_RESEARCH_PROVIDER:'openai',THEBE_AI_BUDGET_ENFORCEMENT_ENABLED:'true',THEBE_AI_BUDGET_RESERVATION_MICRO_USD:'100000'};
  const auth=await readDockResearchFixture(request,e);need(auth?.user_id===c.user&&auth?.tenant_id===c.tenant&&auth.csrf_token===csrf,'fixture_auth');
  const response=await handleGeneralAiRoute({request,path:'/api/ai/general',env:e,auth,readCurrentAuth:()=>readDockResearchFixture(request,e)});
  const x=await response.json().catch(()=>null);need(response.status===200&&x?.ok===true&&typeof x.answer==='string'&&x.answer.trim(),'provider_result_unconfirmed');
  const citations=Array.isArray(x.citations)?x.citations:[];
  if(action==='chat')need(/\b56\b/.test(x.answer),'chat_result_mismatch');
  else need(x.researchPerformed===true&&citations.some(cit=>{try{const u=new URL(cit.url);return u.protocol==='https:'&&(u.hostname==='bankofbotswana.bw'||u.hostname.endsWith('.bankofbotswana.bw'))}catch{return false}}),'official_citation_unconfirmed');
  const ledger=await accounting(db,c);
  need(ledger.reservations===expected+1&&ledger.settlements===expected+1&&ledger.tenantReservations===expected+1&&ledger.knownUsage===expected+1&&ledger.reservedMaximumMicroUsd===(expected+1)*100000&&ledger.valid===true,'metering_unconfirmed');
  const done=await stmt(db,'UPDATE app_state SET version=? WHERE tenant_id=? AND version=?',finished,c.tenant,claimed).run();need(done.meta.changes===1,'step_completion');
  return {kind:action,model:'gpt-6-luna',passed:true,citations:citations.length,officialCitation:action==='research',ledger};
 }
 if(action==='cleanup'){
  need(hex(baseline),'baseline_required');const m=await marker(db,c);
  if(!m){return {cleanupApplied:false,completed:false}}
  need(m.baseline===baseline,'cleanup_baseline');await shape(db,LUNA_SCHEMA);await accountScope(db,c);
  const before=await unrelatedSnapshot(db,c);
  // Preserve both shared immutable ledger and tenant accounting rows. Only test account state is deleted.
  const ledger=await accounting(db,c);need(ledger.reservations<=2&&ledger.tenantReservations<=2&&ledger.reservedMaximumMicroUsd<=200000,'unexpected_usage_count');
  const batch=await db.batch([
   stmt(db,"SELECT CASE WHEN (SELECT count(*) FROM app_state WHERE tenant_id=? AND version=?)=1 THEN 1 ELSE json_extract('invalid','$') END AS verified",c.tenant,m.version),
   stmt(db,'DELETE FROM sessions WHERE tenant_id=? AND user_id=? AND public_id=?',c.tenant,c.user,c.publicId),
   stmt(db,'DELETE FROM app_state WHERE tenant_id=?',c.tenant),
   stmt(db,"DELETE FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active'",c.tenant,c.user),
   stmt(db,'DELETE FROM users WHERE id=? AND email=?',c.user,c.email),
   stmt(db,"DELETE FROM tenants WHERE id=? AND name='Synthetic Luna qualification'",c.tenant),
   stmt(db,"SELECT CASE WHEN (SELECT count(*) FROM users WHERE id=? OR email=?)=0 AND (SELECT count(*) FROM tenants WHERE id=?)=0 AND (SELECT count(*) FROM sessions WHERE tenant_id=? OR user_id=?)=0 THEN 1 ELSE json_extract('invalid','$') END AS verified",c.user,c.email,c.tenant,c.tenant,c.user)]);
  need(batch.every(r=>r.success),'cleanup_batch');
  const unchanged=before===baseline&&await unrelatedSnapshot(db,c)===baseline;
  return {cleanupApplied:true,completed:m.version===5,accountingRetained:true,residualAccounts:0,unrelatedUnchanged:unchanged,ledger};
 }
 if(action==='verify'){
  need(hex(baseline)&&!await marker(db,c)&&await unrelatedSnapshot(db,c)===baseline,'cleanup_verify');
  const r=await first(db,"SELECT (SELECT count(*) FROM tenants WHERE id=?) t,(SELECT count(*) FROM users WHERE id=? OR email=?) u,(SELECT count(*) FROM memberships WHERE tenant_id=? OR user_id=?) m,(SELECT count(*) FROM sessions WHERE tenant_id=? OR user_id=?) s,(SELECT count(*) FROM app_state WHERE tenant_id=?) a",c.tenant,c.user,c.email,c.tenant,c.user,c.tenant,c.user,c.tenant);
  need(Object.values(r).every(x=>x===0),'residual_account');
  const migrated=(await first(db,"SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'general_ai_global_%'")).n>0;
  await shape(db,migrated?LUNA_SCHEMA:BASE_SCHEMA);
  return {residualAccounts:0,unrelatedUnchanged:true,schemaQualified:migrated,ledger:migrated?await accounting(db,c):null};
 }
 throw Error('unknown_action');
}
async function accounting(db,c){
 const r=await first(db,`SELECT
  (SELECT count(*) FROM general_ai_global_reservation) reservations,
  (SELECT count(*) FROM general_ai_global_luna_reservation) lunaTags,
  (SELECT count(*) FROM general_ai_global_luna_settlement) settlements,
  (SELECT count(*) FROM general_ai_global_settlement) legacy,
  (SELECT coalesce(sum(amount_micro_usd),0) FROM general_ai_global_reservation) reservedMaximumMicroUsd,
  (SELECT coalesce(sum(charged_micro_usd),0) FROM general_ai_global_luna_settlement) conservativeChargeMicroUsd,
  (SELECT coalesce(sum(reserved_micro_usd),0) FROM general_ai_global_monthly_budget) finalLedgerMicroUsd,
  (SELECT count(*) FROM ai_budget_reservation WHERE tenant_id=?) tenantReservations,
  (SELECT coalesce(sum(reserved_micro_usd),0) FROM ai_monthly_budget WHERE tenant_id=?) tenantReservedMicroUsd,
  (SELECT count(*) FROM ai_usage_journal WHERE tenant_id=? AND model='gpt-6-luna' AND provider='openai' AND usage_known=1) knownUsage,
  (SELECT count(*) FROM ai_usage_journal WHERE tenant_id=?) totalUsage,
  (SELECT count(*) FROM general_ai_global_luna_settlement WHERE search_calls=1) meteredSearches
 `,c.tenant,c.tenant,c.tenant,c.tenant);
 const valid=r.legacy===0&&r.lunaTags===r.reservations&&r.settlements<=r.reservations&&r.reservedMaximumMicroUsd===r.reservations*100000&&r.finalLedgerMicroUsd===r.conservativeChargeMicroUsd+(r.reservations-r.settlements)*100000&&r.tenantReservedMicroUsd===r.tenantReservations*100000&&r.totalUsage===r.knownUsage&&r.meteredSearches<=1;
 return {...r,valid};
}
const deny=(status=404)=>new Response(null,{status,headers:{'cache-control':'private, no-store'}});
const same=(a,b)=>{if(!hex(a)||!hex(b))return false;let diff=0;for(let i=0;i<64;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0};
export async function handle(request,env){
 try{
  if(request.url!==PRIVATE_URL||request.method!=='POST'||env.APP_ENV!=='staging'||env.LUNA_ONLY!=='true'||!same(request.headers.get('x-luna-control'),env.LUNA_CONTROL)||env.THEBE_GENERAL_AI_ENABLED!=='false'||env.THEBE_GENERAL_AI_RESEARCH_ENABLED!=='false')return deny();
  const c=fixtureScope(env.LUNA_NONCE,env.LUNA_CONTROL,Number(env.LUNA_DEADLINE)),now=Date.now();need(c.deadline-now<=300000&&now<=c.deadline+120000,'window_bound');
  const text=await request.text();need(text.length<300,'body_size');const x=JSON.parse(text);need(Object.keys(x).every(k=>['action','baseline'].includes(k)),'action_fields');
  need(['cleanup','verify'].includes(x.action)?now>=c.deadline:now<c.deadline,'window_boundary');
  return Response.json(await command(env,c,x.action,x.baseline),{headers:{'cache-control':'private, no-store'}});
 }catch(e){return Response.json({error:/^[a-z0-9_]+$/.test(e.message)?e.message:'luna_step_failed'},{status:409,headers:{'cache-control':'private, no-store'}})}
}
export default {fetch:handle};
