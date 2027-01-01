// Copied into the immutable candidate checkout for private staging only.
// No public route, generic SQL, production bindings, provider credentials, or caller-selected fixtures.
import worker from './worker.js';
import {createAccessProtectedGateway} from '../../server/quotation-commercial-staging-gateway.mjs';
import {REGISTRATION_LEGAL_VERSION} from '../../shared/registration-legal-acceptance.js';
import {TABLES,SCHEMA_HASH,CONSENT_MIGRATION} from './release-747-billing-schema.mjs';

export const DB_ID='9d1b8852-4424-46e9-ba24-cdad5ced215f';
export const ORIGIN='https://dock-staging.thebedesk.com', PATH='/dock-staging/release-747-billing';
export const STEPS=['register-customer','register-others','login-customer','login-other','login-admin','trial','trial-expire','checkout','submit','approval-guards','approve','replay','paid-expire','renew-checkout','renew-approve','final-confirm','logout'];
const ACTORS=['customer','other','admin'];
const EMAIL=(nonce,who)=>'activation-'+nonce+'-'+who+'@example.invalid';
const NAME=(nonce,who)=>'Synthetic 747 '+nonce+' '+who;
const need=(ok,code)=>{if(!ok)throw Error(code)};
const hex=(v,n=64)=>typeof v==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(v);
const enc=new TextEncoder();
const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
const hmac=async (secret,message)=>Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']),enc.encode(message))),x=>x.toString(16).padStart(2,'0')).join('');
const s=(db,sql,...args)=>db.prepare(sql).bind(...args);
const first=(db,sql,...args)=>s(db,sql,...args).first();
function config(env){
 const nonce=env.BILLING_NONCE,control=env.BILLING_CONTROL,deadline=Number(env.BILLING_DEADLINE);
 need(env.APP_ENV==='staging'&&env.BILLING_REHEARSAL_ONLY==='true'&&hex(nonce,32)&&hex(control)&&Number.isSafeInteger(deadline)&&env.DB,'scope');
 return {nonce,control,deadline,sessionSecret:control+'|session',auditSecret:control+'|audit',password:'SyntheticOnly747-'+nonce+'!'};
}
async function identity(db){const x=await first(db,'SELECT database_id,environment FROM billing_staging_identity WHERE id=1');need(x?.database_id===DB_ID&&x?.environment==='billing-staging','database_identity')}
const norm=x=>x.replace(/\s+/g,' ').replace(/CREATE (TABLE|INDEX|UNIQUE INDEX|TRIGGER) IF NOT EXISTS /ig,'CREATE $1 ').trim();
export async function schema(db,consent=false){
 await identity(db);
 const r=await s(db,"SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE tbl_name IN ("+TABLES.map(()=>'?').join(',')+") AND sql IS NOT NULL ORDER BY type,name",...TABLES).all();
 need(r.results?.length===35&&await digest(JSON.stringify(r.results.map(x=>[x.type,x.name,x.tbl_name,norm(x.sql)])))===SCHEMA_HASH,'schema_mismatch');
 const c=await s(db,"SELECT type,name,sql FROM sqlite_schema WHERE name IN ('registration_legal_acceptances','registration_legal_acceptances_no_update') ORDER BY type").all();
 need(consent?c.results?.length===2&&c.results.every((x,i)=>norm(x.sql).replace(/;$/,'')===norm(CONSENT_MIGRATION[i]).replace(/;$/,'')):c.results?.length===0,'consent_schema_mismatch');
}
async function snapshot(db){
 // Stage data never leaves this function. Return a digest, not records or credentials.
 const results=await db.batch(TABLES.map(t=>s(db,'SELECT * FROM '+t+' LIMIT 501')));
 need(results.length===TABLES.length&&results.every(x=>x.success&&Array.isArray(x.results)&&x.results.length<=500),'snapshot_out_of_bounds');
 return digest(JSON.stringify(results.map(x=>x.results.map(row=>JSON.stringify(Object.entries(row).sort(([a],[b])=>a.localeCompare(b)))).sort())));
}
const markKey=c=>digest('billing-rehearsal|'+c.control+'|'+c.nonce);
const markScope=(c,h)=>'billing-rehearsal:'+c.nonce+':'+h;
async function marker(db,c){const key=await markKey(c),row=await first(db,'SELECT scope,count FROM auth_rate_limits WHERE key_hash=?',key);if(!row)return null;const prefix='billing-rehearsal:'+c.nonce+':';need(row.scope.startsWith(prefix)&&hex(row.scope.slice(prefix.length))&&Number.isInteger(row.count)&&((row.count>=0&&row.count<=STEPS.length)||(row.count>1000&&row.count<=1000+STEPS.length)),'marker_mismatch');return {key,count:row.count,hash:row.scope.slice(prefix.length),scope:row.scope}}
async function getFixture(db,c,who){
 const x=await first(db,'SELECT u.id user_id,t.id tenant_id,t.name,m.role,m.status,(SELECT count(*) FROM memberships z WHERE z.user_id=u.id OR z.tenant_id=t.id) scope_count FROM users u JOIN memberships m ON m.user_id=u.id JOIN tenants t ON t.id=m.tenant_id WHERE u.email=?',EMAIL(c.nonce,who));
 need(x&&x.name===NAME(c.nonce,who)&&x.role==='owner'&&x.status==='active','fixture_identity');
 need(x.scope_count===1,'fixture_membership_scope');return x;
}
async function scopedCount(db,table,tenant_id,extra='',...args){
 need(TABLES.includes(table),'unknown_table');return (await first(db,'SELECT count(*) n FROM '+table+' WHERE tenant_id=?'+extra,tenant_id,...args)).n;
}
const rateMaterial=c=>[
 ['register-ip',900,'198.51.100.201|'],['register-platform',3600,'subject|platform'],
 ['login-ip',600,'198.51.100.202|'],
 ...ACTORS.flatMap(a=>[['register-account',3600,'subject|'+EMAIL(c.nonce,a)],['login-account',600,'subject|'+EMAIL(c.nonce,a)]])
];
async function rateKeys(c){const keys=[];for(const [scope,window,material] of rateMaterial(c)){for(let bucket=Math.floor((c.deadline-300000)/1000/window)-1;bucket<=Math.floor((c.deadline+120000)/1000/window);bucket++)keys.push(await hmac(c.sessionSecret+'|auth-rate-v2',scope+'|'+bucket+'|'+material));}return [...new Set(keys)]}
async function assertNoFixtures(db,c){const r=await first(db,'SELECT (SELECT count(*) FROM users WHERE email IN (?,?,?)) u,(SELECT count(*) FROM tenants WHERE name IN (?,?,?)) t',...ACTORS.map(a=>EMAIL(c.nonce,a)),...ACTORS.map(a=>NAME(c.nonce,a)));need(r.u===0&&r.t===0,'fixture_collision')}
const exact=(a,b,code)=>need(a===b,code);
async function runStep(db,c,cmd,sessions){
 const ORIGIN_INTERNAL='https://activation-747.example.invalid';
 const env={DB:db,APP_ENV:'staging',PUBLIC_ORIGIN:ORIGIN_INTERNAL,PUBLIC_APP_URL:ORIGIN_INTERNAL,REGISTRATION_MODE:'open',DEPLOYMENT_PROFILE:'offline-customer-activation',
  SESSION_SECRET:c.sessionSecret,AUDIT_INTEGRITY_SECRET:c.auditSecret,PLATFORM_ADMIN_EMAILS:EMAIL(c.nonce,'admin'),PAYMENT_PROVIDER:'none',
  THEBE_BANK_NAME:'SYNTHETIC TEST BANK - NO FUNDS',THEBE_BANK_ACCOUNT_NUMBER:'00000000000',THEBE_BANK_BRANCH_NAME:'OFFLINE ONLY',THEBE_BANK_BRANCH_CODE:'000000',THEBE_BANK_SWIFT_CODE:'TESTBWXX',
  EVIDENCE_UPLOADS_ENABLED:'true',THEBE_AI_EXPORTS_ENABLED:'false',THEBE_GENERAL_AI_ENABLED:'false',THEBE_GENERAL_AI_RESEARCH_ENABLED:'false',THEBE_LIVE_VOICE_ENABLED:'false',POP_UPLOAD_STAGING_ENABLED:'false',AI_FEATURES_DEFAULT:'off'};
 const cache={};
 const fixture=async who=>cache[who]??(cache[who]=await getFixture(db,c,who));
 async function call(path,{method='GET',body,who,key,unauth=false}={}){
  let headers={origin:ORIGIN_INTERNAL,'cf-connecting-ip':path==='/api/auth/register'?'198.51.100.201':'198.51.100.202',...(body!==undefined?{'content-type':'application/json'}:{}),...(key?{'idempotency-key':c.nonce+'-'+key}:{})};
  if(who){const v=sessions[who];need(v&&typeof v.cookie==='string'&&typeof v.csrf==='string'&&v.cookie.length<300&&v.csrf.length<200,'session_input');
   const raw=v.cookie.match(/^(?:__Host-bw_session|bw_session)=([A-Za-z0-9_-]+)$/);need(raw,'session_format');
   const found=await first(db,'SELECT user_id,tenant_id,csrf_token FROM sessions WHERE token_hash=?',await hmac(c.sessionSecret,decodeURIComponent(raw[1])));
   const f=await fixture(who);
   need(unauth?!found:found?.user_id===f.user_id&&found.tenant_id===f.tenant_id&&found.csrf_token===v.csrf,'session_scope');
   headers={...headers,cookie:v.cookie,'x-csrf-token':v.csrf};
  }
  const res=await worker.fetch(new Request(ORIGIN_INTERNAL+path,{method,headers,...(body!==undefined?{body:JSON.stringify(body)}:{})}),env,{waitUntil(){}});
  let data={};try{data=await res.json()}catch{}
  return {status:res.status,data,cookie:res.headers.get('set-cookie')};
 }
 const reg=(a,accepted=true)=>call('/api/auth/register',{method:'POST',body:{email:EMAIL(c.nonce,a),companyName:NAME(c.nonce,a),password:c.password,plan:'starter',legalAcceptance:{version:REGISTRATION_LEGAL_VERSION,accepted}}});
 const whoCount=async()=>{const q=await first(db,'SELECT count(*) n FROM users WHERE email IN (?,?,?)',...ACTORS.map(a=>EMAIL(c.nonce,a)));return q.n};
 const billing=async (who,status,current,plan)=>{const r=await call('/api/billing/status',{who});need(r.status===200&&r.data.status===status&&r.data.periodCurrent===current&&r.data.plan===plan,'billing_status');return r.data};
 const gate=async(who,enabled)=>{const e=await call('/api/entitlements',{who});need(e.status===200&&e.data.periodCurrent===enabled&&e.data.entitlements.find(x=>x.feature_key==='core_compliance')?.enabled===(enabled?1:0),'entitlement');const p=await call('/api/evidence/integrity-upload',{method:'POST',who});need(p.status===(enabled?400:402)&&p.data.error===(enabled?'empty_upload':'feature_not_in_plan'),'mutation_gate')};
 const state=async()=>{const r=await call('/api/state',{who:'customer'});need(r.status===200&&r.data.state.syntheticActivationFixture===c.nonce,'retained_state')};
 const checkout=async (key)=>{const r=await call('/api/payments/subscription-checkout',{method:'POST',who:'customer',key,body:{plan:'business',billingCycle:'monthly'}});need([200,201].includes(r.status)&&r.data.paymentOrder.amountBwp===349&&r.data.bankTransfer.bankName===env.THEBE_BANK_NAME&&r.data.bankTransfer.accountNumber===env.THEBE_BANK_ACCOUNT_NUMBER,'checkout');return r.data.paymentOrder.id};
 const order=async renewal=>{const f=await fixture('customer');const r=await s(db,'SELECT id FROM payment_orders WHERE tenant_id=? ORDER BY created_at,id',f.tenant_id).all();need(r.results.length===(renewal?2:1),'order_count');if(!renewal)return r.results[0].id;const old=await first(db,'SELECT payment_order_id FROM manual_payment_submissions WHERE tenant_id=? AND bank_reference=?',f.tenant_id,c.nonce.toUpperCase()+'-1');const fresh=r.results.filter(x=>x.id!==old?.payment_order_id);need(fresh.length===1,'renewal_order_identity');return fresh[0].id};
 const reference=n=>c.nonce.toUpperCase()+'-'+n;
 const submit=async(who,n,oid)=>call('/api/payments/manual-bank/submit',{method:'POST',who,key:'submit-'+who+'-'+n,body:{paymentOrderId:oid,bankReference:reference(n)}});
 const sid=async n=>{const f=await fixture('customer');const r=await first(db,'SELECT id FROM manual_payment_submissions WHERE tenant_id=? AND bank_reference=?',f.tenant_id,reference(n));need(r?.id,'submission_identity');return r.id};
 const approve=async(who,n,flags={})=>call('/api/platform/billing/manual-payments/'+await sid(n)+'/approve',{method:'POST',who,body:{bankFundsConfirmed:true,bankAmountMatched:true,bankTransactionMatched:true,bankTransactionId:'SYNTHETIC-'+reference(n),...flags}});
 const fulfilled=async n=>{const f=await fixture('customer');exact(await scopedCount(db,'payment_fulfillments',f.tenant_id," AND fulfillment_status='applied'"),n,'fulfillment_count');exact(await scopedCount(db,'manual_payment_events',f.tenant_id," AND event_type='approved_and_activated'"),n,'approval_count')};
 if(cmd==='register-customer'){exact((await reg('customer',false)).status,400,'consent_denial');exact(await whoCount(),0,'registration_denial_wrote_user');exact((await reg('customer')).status,202,'register');exact((await reg('customer')).status,202,'duplicate_register');exact(await whoCount(),1,'duplicate_user');return {}}
 if(cmd==='register-others'){for(const a of ['other','admin'])exact((await reg(a)).status,202,'register_other');exact(await whoCount(),3,'registered_count');for(const a of ACTORS){const x=await fixture(a);exact((await first(db,'SELECT count(*) n FROM registration_legal_acceptances WHERE tenant_id=? AND user_id=?',x.tenant_id,x.user_id)).n,1,'legal_record')}return {}}
 if(cmd.startsWith('login-')){const who=cmd.slice(6);const f=await fixture(who);const r=await call('/api/auth/login',{method:'POST',body:{email:EMAIL(c.nonce,who),password:c.password}});need(r.status===200&&r.data.user.tenantId===f.tenant_id&&r.data.user.id===f.user_id&&r.cookie&&r.data.csrfToken,'login');return {actor:who,session:{cookie:r.cookie.split(';')[0],csrf:r.data.csrfToken}}}
 if(cmd==='trial'){const f=await fixture('customer');await billing('customer','trialing',true,'starter');need((await first(db,"SELECT abs((julianday(trial_ends_at)-julianday('now'))-14)<0.01 exact FROM subscriptions WHERE tenant_id=?",f.tenant_id)).exact===1,'trial_duration');await gate('customer',true);await s(db,'INSERT INTO app_state(tenant_id,version,state_json) VALUES(?,1,?) ON CONFLICT(tenant_id) DO UPDATE SET state_json=excluded.state_json',f.tenant_id,JSON.stringify({syntheticActivationFixture:c.nonce})).run();await state();return {}}
 if(cmd==='trial-expire'){const f=await fixture('customer');await s(db,"UPDATE subscriptions SET trial_ends_at=datetime('now','-1 second') WHERE tenant_id=?",f.tenant_id).run();await billing('customer','expired',false,'starter');await gate('customer',false);await state();return {}}
 if(cmd==='checkout'){const id=await checkout('checkout-1');exact(await checkout('checkout-1'),id,'duplicate_checkout');exact(await order(false),id,'order_scope');exact((await submit('other',1,id)).status,404,'foreign_submission');return {}}
 if(cmd==='submit'){exact((await submit('customer',1,await order(false))).status,201,'submit');await billing('customer','expired',false,'starter');await gate('customer',false);exact((await approve('customer',1)).status,403,'customer_approval_denial');await fulfilled(0);return {}}
 if(cmd==='approval-guards'){for(const f of ['bankFundsConfirmed','bankAmountMatched','bankTransactionMatched'])exact((await approve('admin',1,{[f]:false})).status,400,'bank_attestation_guard');await fulfilled(0);return {}}
 if(cmd==='approve'){const r=await approve('admin',1);need(r.status===200&&r.data.activated===true,'paid_activation');await billing('customer','active',true,'business');await gate('customer',true);await fulfilled(1);return {}}
 if(cmd==='replay'){const paid=await billing('customer','active',true,'business');exact((await approve('admin',1)).status,409,'replay_denial');exact((await billing('customer','active',true,'business')).current_period_ends_at,paid.current_period_ends_at,'duplicate_extension');return {}}
 if(cmd==='paid-expire'){const cust=await fixture('customer'),other=await fixture('other');await db.batch([s(db,"UPDATE subscriptions SET current_period_ends_at=datetime('now','-1 second') WHERE tenant_id=?",cust.tenant_id),s(db,"UPDATE subscriptions SET trial_ends_at=datetime('now','-1 second') WHERE tenant_id=?",other.tenant_id)]);await billing('customer','expired',false,'business');await gate('customer',false);await state();await billing('other','expired',false,'starter');await gate('other',false);return {}}
 if(cmd==='renew-checkout'){const id=await checkout('checkout-2');exact(id,await order(true),'renewal_order');exact((await submit('customer',2,id)).status,201,'renewal_submit');await billing('customer','expired',false,'business');return {}}
 if(cmd==='renew-approve'){const r=await approve('admin',2);need(r.status===200&&r.data.activated===true,'renewal');await billing('customer','active',true,'business');await gate('customer',true);await fulfilled(2);return {}}
 if(cmd==='final-confirm'){await billing('other','expired',false,'starter');await gate('other',false);exact(await scopedCount(db,'payment_fulfillments',(await fixture('other')).tenant_id),0,'foreign_fulfillment');await state();return {}}
 if(cmd==='logout'){for(const who of ACTORS){exact((await call('/api/auth/logout',{method:'POST',who,body:{}})).status,200,'logout');exact((await call('/api/auth/me',{who,unauth:true})).status,401,'revoked_session');exact(await scopedCount(db,'sessions',(await fixture(who)).tenant_id),0,'session_residue')}return {}}
 throw Error('unknown_command');
}
export async function command(db,c,action,session={},baseline){
 const m=await marker(db,c);
 if(action==='inspect'){need(!m,'already_started');await schema(db);await assertNoFixtures(db,c);return {baseline:await snapshot(db)}}
 if(action==='start'){need(!m&&hex(baseline),'start_scope');await schema(db);await assertNoFixtures(db,c);need(await snapshot(db)===baseline,'baseline_changed');const key=await markKey(c);const result=await db.batch([s(db,'INSERT INTO auth_rate_limits(key_hash,scope,count,window_start,expires_at) VALUES(?,?,0,?,datetime(\'now\',\'+15 minutes\'))',key,markScope(c,baseline),Math.floor(Date.now()/1000)),...CONSENT_MIGRATION.map(q=>s(db,q))]);need(result.every(x=>x.success),'migration_receipt');await schema(db,true);return {started:true}}
 if(action==='cleanup')return cleanup(db,c,m,baseline);
 if(action==='verify'){need(!m&&hex(baseline),'cleanup_marker_remains');await schema(db);need(await snapshot(db)===baseline,'unrelated_snapshot_changed');return {residual:0,unrelatedUnchanged:true,schemaRestored:true}}
 need(m&&STEPS[m.count]===action,'step_order');
 // The atomic claim occurs before any effect. Never repeat an ambiguous step.
 const claim=await s(db,'UPDATE auth_rate_limits SET count=? WHERE key_hash=? AND scope=? AND count=?',1000+m.count+1,m.key,m.scope,m.count).run();need(claim.meta.changes===1,'step_claim');
 const result=await runStep(db,c,action,session);
 const finished=await s(db,'UPDATE auth_rate_limits SET count=? WHERE key_hash=? AND scope=? AND count=?',m.count+1,m.key,m.scope,1000+m.count+1).run();need(finished.meta.changes===1,'step_completion');
 return result;
}
async function cleanup(db,c,m,baseline){
 await identity(db);need(hex(baseline),'baseline_required');
 if(!m){await schema(db);return {cleanupApplied:false,completed:false}}
 need(m.hash===baseline,'cleanup_baseline_mismatch');await schema(db,true);
 // Registration is atomic. Every discovered user has exactly one run-owned tenant.
 const fixtures=[];
 for(const who of ACTORS){const exists=await first(db,'SELECT id FROM users WHERE email=?',EMAIL(c.nonce,who));if(exists)fixtures.push(await getFixture(db,c,who));else exact((await first(db,'SELECT count(*) n FROM tenants WHERE name=?',NAME(c.nonce,who))).n,0,'orphan_tenant')}
 const ts=fixtures.map(x=>x.tenant_id),us=fixtures.map(x=>x.user_id);
 // No unrelated consent is ever removed, even if an existing staging account registered unexpectedly.
 const legal=(await first(db,'SELECT count(*) n FROM registration_legal_acceptances')).n;
 need(legal===fixtures.length,'consent_scope_drift');
 const rate=await rateKeys(c);need(rate.length<=95,'rate_key_limit');
 const queries=[],deletionTables=['audit_events','audit_chain_state','manual_payment_events','manual_payment_submissions','payment_fulfillments','payment_reconciliation','payment_settlement_claims','api_idempotency','payment_orders','sessions','app_state','subscriptions','registration_legal_acceptances','memberships'];
 // Do not let cascading foreign keys remove records from any other table.
 // Read only schema metadata; SQL identifiers are strictly validated.
 const fk=(await s(db,"SELECT m.name t,p.[from] col,p.[table] parent FROM sqlite_schema m JOIN pragma_foreign_key_list(m.name) p WHERE m.type='table' AND m.name NOT LIKE '_cf_%' AND m.name NOT LIKE 'sqlite_%' AND p.[table] IN ('users','tenants') ORDER BY m.name,p.[from]").all()).results;
 need(Array.isArray(fk)&&fk.every(x=>/^[A-Za-z_][A-Za-z0-9_]*$/.test(x.t)&&/^[A-Za-z_][A-Za-z0-9_]*$/.test(x.col)),'foreign_key_inventory');
 const placeholders=ids=>ids.map(()=>'?').join(',');
 const incoming=[];
 if(ts.length){
  for(const f of fk){if(!deletionTables.includes(f.t)){const ids=f.parent==='users'?us:ts;incoming.push({condition:'NOT EXISTS(SELECT 1 FROM '+f.t+' WHERE '+f.col+' IN ('+placeholders(ids)+'))',args:ids})}else if(f.parent==='users'){incoming.push({condition:'NOT EXISTS(SELECT 1 FROM '+f.t+' WHERE '+f.col+' IN ('+placeholders(us)+') AND tenant_id NOT IN ('+placeholders(ts)+'))',args:[...us,...ts]})}}
  incoming.push({condition:'NOT EXISTS(SELECT 1 FROM audit_events WHERE actor_user_id IN ('+placeholders(us)+') AND tenant_id NOT IN ('+placeholders(ts)+'))',args:[...us,...ts]});
  for(const t of deletionTables)queries.push(s(db,'DELETE FROM '+t+' WHERE tenant_id IN ('+placeholders(ts)+')',...ts));
  queries.push(s(db,'DELETE FROM users WHERE id IN ('+placeholders(us)+') AND email IN (?,?,?)',...us,...ACTORS.map(a=>EMAIL(c.nonce,a))),s(db,'DELETE FROM tenants WHERE id IN ('+placeholders(ts)+') AND name IN (?,?,?)',...ts,...ACTORS.map(a=>NAME(c.nonce,a))));
 }
 // Batch limited to exact IDs and one-time random HMAC keys. D1 batch is atomic.
 // A postcondition failure aborts and rolls back the entire batch rather than deleting unrelated data.
 const guard=(condition,...a)=>s(db,"SELECT CASE WHEN ("+condition+") THEN 1 ELSE json_extract('not-json','$') END AS verified",...a);
 const pre=guard('(SELECT count(*) FROM registration_legal_acceptances)=? AND (SELECT count(*) FROM auth_rate_limits WHERE key_hash=? AND scope=? AND count=?)=1',legal,m.key,m.scope,m.count);
 const post=guard('(SELECT count(*) FROM registration_legal_acceptances)=0 AND (SELECT count(*) FROM users WHERE email IN (?,?,?))=0 AND (SELECT count(*) FROM tenants WHERE name IN (?,?,?))=0',...ACTORS.map(a=>EMAIL(c.nonce,a)),...ACTORS.map(a=>NAME(c.nonce,a)));
 const incomingGuards=[];for(let i=0;i<incoming.length;i+=12){const group=incoming.slice(i,i+12);incomingGuards.push(guard(group.map(x=>x.condition).join(' AND '),...group.flatMap(x=>x.args)))}
 need(incomingGuards.length<=20,'foreign_key_guard_budget');
 const result=await db.batch([pre,...incomingGuards,...queries,post,s(db,'DROP TRIGGER registration_legal_acceptances_no_update'),s(db,'DROP TABLE registration_legal_acceptances'),s(db,'DELETE FROM auth_rate_limits WHERE key_hash IN ('+rate.map(()=>'?').join(',')+')',...rate),s(db,'DELETE FROM auth_rate_limits WHERE key_hash=? AND scope=?',m.key,m.scope)]);
 need(result.every(x=>x.success),'cleanup_batch');
 return {cleanupApplied:true,completed:m.count===STEPS.length};
}
const deny=(status=404)=>new Response(null,{status,headers:{'cache-control':'private, no-store'}});
function same(a,b){if(!hex(a)||!hex(b))return false;let n=0;for(let i=0;i<64;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0}
export async function handle(request,env,{now=Date.now,fetchImpl=fetch}={}){
 try{const c=config(env);
  if(request.url!==ORIGIN+PATH||request.method!=='POST'||request.headers.get('origin')!==ORIGIN||!same(request.headers.get('x-release-747-billing'),c.control)||now()>c.deadline+120000||c.deadline-now()>300000)return deny();
  const gateway=createAccessProtectedGateway({workspaceOrigin:ORIGIN,teamOrigin:env.BILLING_ACCESS_TEAM_ORIGIN,audience:env.BILLING_ACCESS_AUD,fetchImpl,now,
   authorizeIdentity:claim=>claim.sub===''&&claim.common_name===env.BILLING_SERVICE_CLIENT_ID&&claim.type==='app',
   forward:async verified=>{try{const length=verified.headers.get('content-length');need(length===null||(/^\d+$/.test(length)&&Number(length)<3000),'body_size');let text='';if(verified.body){const reader=verified.body.getReader(),decoder=new TextDecoder();let bytes=0;try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;need(bytes<3000,'body_size');text+=decoder.decode(value,{stream:true})}text+=decoder.decode()}finally{void reader.cancel().catch(()=>{});reader.releaseLock()}}need(text.length<3000,'body_size');const {action,sessions={},baseline}=JSON.parse(text);need(['cleanup','verify'].includes(action)?now()>=c.deadline:now()<c.deadline,'window_boundary');need(Object.keys(sessions).every(k=>ACTORS.includes(k)),'actor_scope');const result=await command(env.DB,c,action,sessions,baseline);return Response.json(result,{headers:{'cache-control':'private, no-store'}})}catch(e){return Response.json({error:/^[a-z0-9_]+$/.test(e.message)?e.message:'rehearsal_step_failed'},{status:409,headers:{'cache-control':'private, no-store'}})}}});
  return await gateway.fetch(request);
 }catch{return deny()}
}
export default {fetch:handle};
