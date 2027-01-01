// Release 747 recovery only. Never mount in the application or a production Worker.
import {createAccessProtectedGateway} from '../../server/quotation-commercial-staging-gateway.mjs';
export const DATABASE='c63255cf-c589-4f6b-99c7-2d2e437566b5';
export const TENANT='dock-fixture-daa70d8f4aacc90e014df1fe7843c30b-tenant';
const USER=TENANT.replace(/-tenant$/,'-user'), EMAIL=TENANT.replace(/-tenant$/,'@dock.invalid'), SESSION=TENANT.replace(/-tenant$/,'-session');
export const ORIGIN='https://dock-staging.thebedesk.com', PATH='/dock-staging/release-747-cleanup';
const expected=[1,1,1,0,1,1,2,2,0,1];
// Explicit known schema: audit_events has a cascading FK; require zero matching audit rows.
// Unrelated snapshots never leave the isolated Worker. No caller-controlled SQL or ID.
const inventory=[
 ['tenants','id,name','id=?',[TENANT]],
 ['users','id,email,display_name,onboarding_complete,session_generation','id=? OR email=?',[USER,EMAIL]],
 ['memberships','tenant_id,user_id,role,status','user_id=? OR tenant_id=?',[USER,TENANT]],
 ['sessions','token_hash,public_id,user_id,tenant_id,role,csrf_token,session_generation,created_at,last_seen_at,expires_at','user_id=? OR tenant_id=? OR public_id=?',[USER,TENANT,SESSION]],
 ['app_state','tenant_id,version,state_json,updated_at','tenant_id=?',[TENANT]],
 ['ai_monthly_budget','tenant_id,period,limit_micro_usd,reserved_micro_usd','tenant_id=?',[TENANT]],
 ['ai_budget_reservation','tenant_id,period,request_id,amount_micro_usd,created_at','tenant_id=?',[TENANT]],
 ['ai_usage_journal','tenant_id,request_id,provider,model,usage_known,input_tokens,output_tokens,cached_input_tokens,created_at','tenant_id=?',[TENANT]],
 ['audit_events','id,tenant_id,actor_user_id,event_type,entity_type,entity_id,event_data,created_at','tenant_id=? OR actor_user_id=?',[TENANT,USER]],
 ['dock_staging_identity','id,database_id,environment','id=1',[]]
];
const need=(ok,code)=>{if(!ok)throw Error(code)};
const stmt=(db,sql,params=[])=>db.prepare(sql).bind(...params);
const schemaSql="SELECT type,name,tbl_name,sql FROM sqlite_master WHERE type IN ('table','trigger') AND name NOT LIKE 'sqlite_%' AND name NOT IN ('_cf_KV','_cf_METADATA') ORDER BY type,name";
export const SCHEMA_SHA256='c877974a6c52a711a00531124d8801e605bf921189556c68286513a267a31d15';
const config=inventory.map(([name])=>`table:${name}:${name}`).concat('trigger:ai_budget_reservation_guard:ai_budget_reservation').sort();
const identitySql=`(SELECT count(*) FROM dock_staging_identity WHERE id=1 AND database_id=? AND environment='dock-hosted-staging')=1
 AND (SELECT count(*) FROM tenants WHERE id=? AND name='Synthetic document window')=1
 AND (SELECT count(*) FROM users WHERE id=? AND email=? AND display_name='Synthetic document tester')=1
 AND (SELECT count(*) FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active')=1
 AND (SELECT count(*) FROM ai_usage_journal WHERE tenant_id=? AND provider='openai' AND usage_known=1)=2
 AND (SELECT sum(amount_micro_usd) FROM ai_budget_reservation WHERE tenant_id=?)=200000`;
const identityArgs=[DATABASE,TENANT,USER,EMAIL,TENANT,USER,TENANT,TENANT];
export function scopeQuery(){return {sql:'SELECT '+inventory.map(([name,,where])=>`(SELECT count(*) FROM ${name} WHERE ${where}) AS ${name}`).join(','),params:inventory.flatMap(x=>x[3])}}
const snapshotSql=([name,columns,where])=>`SELECT json_group_array(json_array(${columns})) AS snapshot FROM (SELECT ${columns} FROM ${name} WHERE NOT (${where}) ORDER BY ${columns})`;
// D1 batch is one transaction. Invalid JSON aborts on a false guard; no sentinel
// row or temporary schema is created. Both preconditions and postconditions are
// checked INSIDE the transaction; a postcondition error rolls back all deletes.
const guard=(db,condition,params)=>stmt(db,`SELECT CASE WHEN (${condition}) THEN 1 ELSE json_extract('not-json','$') END AS verified`,params);
const countsGuard=(db,counts)=>guard(db,inventory.map(([name,,where])=>`(SELECT count(*) FROM ${name} WHERE ${where})=?`).join(' AND '),inventory.flatMap((x,i)=>[...x[3],counts[i]]));
function schemaGuard(db,rows){
 const json=JSON.stringify(rows.map(x=>[x.type,x.name,x.tbl_name,x.sql]));
 return guard(db,`(SELECT json_group_array(json_array(type,name,tbl_name,sql)) FROM (${schemaSql}))=?`,[json]);
}
export async function cleanupExactFixture(db){
 need(db?.prepare&&db?.batch,'database_binding_required');
 const {results:rows}=await stmt(db,schemaSql).all();
 need(Array.isArray(rows)&&JSON.stringify(rows.map(r=>`${r.type}:${r.name}:${r.tbl_name}`).sort())===JSON.stringify(config),'unexpected_schema');
 const schemaBytes=new TextEncoder().encode(JSON.stringify(rows.map(r=>[r.type,r.name,r.tbl_name,r.sql])));
 const schemaHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',schemaBytes)),b=>b.toString(16).padStart(2,'0')).join('');
 need(schemaHash===SCHEMA_SHA256,'schema_fingerprint_mismatch');
 // The existing reservation guard may INSERT/UPDATE accounting on INSERT only;
 // no DELETE trigger or unknown table is admitted. Schema is rechecked in batch.
 need(rows.find(r=>r.type==='trigger')?.sql?.toUpperCase().includes('BEFORE INSERT ON AI_BUDGET_RESERVATION'),'unexpected_trigger');
 const snapshots=[];
 for(const item of inventory){
  const snap=(await stmt(db,snapshotSql(item),item[3]).first())?.snapshot;
  need(typeof snap==='string'&&new TextEncoder().encode(snap).length<=16000,'unrelated_inventory_limit');snapshots.push(snap);
 }
 const verifySnapshots=()=>inventory.map((item,i)=>guard(db,`(${snapshotSql(item).replace(' AS snapshot','')})=?`,[...item[3],snapshots[i]]));
 const deletions=[
  ['ai_usage_journal','tenant_id=?',[TENANT]],['ai_budget_reservation','tenant_id=?',[TENANT]],['ai_monthly_budget','tenant_id=?',[TENANT]],['app_state','tenant_id=?',[TENANT]],
  ['memberships',"tenant_id=? AND user_id=? AND role='owner' AND status='active'",[TENANT,USER]],['users',"id=? AND email=? AND display_name='Synthetic document tester'",[USER,EMAIL]],['tenants',"id=? AND name='Synthetic document window'",[TENANT]]
 ];
 const before=[schemaGuard(db,rows),guard(db,identitySql,identityArgs),countsGuard(db,expected),...verifySnapshots()];
 const cleanup=deletions.map(([name,where,params])=>stmt(db,`DELETE FROM ${name} WHERE ${where}`,params));
 const after=[guard(db,"(SELECT count(*) FROM dock_staging_identity WHERE id=1 AND database_id=? AND environment='dock-hosted-staging')=1",[DATABASE]),countsGuard(db,[0,0,0,0,0,0,0,0,0,1]),schemaGuard(db,rows),...verifySnapshots()];
 const result=await db.batch([...before,...cleanup,...after]);
 need(Array.isArray(result)&&result.length===before.length+cleanup.length+after.length&&result.every(r=>r?.success===true),'batch_receipt_unverified');
 need(result.slice(before.length,before.length+cleanup.length).every((r,i)=>r.meta?.changes===[2,2,1,1,1,1,1][i]),'delete_receipt_unverified');
 return {removed:9,residual:0,unrelatedUnchanged:true};
}
const deny=(status=404)=>new Response(null,{status,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff'}});
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const same=(a,b)=>{if(!hex(a)||!hex(b))return false;let diff=0;for(let i=0;i<64;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0};
async function empty(request){if(request.headers.get('content-length')!==null&&request.headers.get('content-length')!=='0')return false;if(!request.body)return true;const reader=request.body.getReader();try{const {done,value}=await reader.read();return done&&(!value||value.byteLength===0)}finally{void reader.cancel().catch(()=>{});reader.releaseLock()}}
export async function handleCleanup(request,env,{now=()=>Date.now(),fetchImpl=fetch}={}){
 const deadline=Number(env?.CLEANUP_DEADLINE_MS),active=()=>Number.isSafeInteger(deadline)&&deadline>now()&&deadline-now()<=180000;
 if(env?.APP_ENV!=='staging'||env.CLEANUP_ONLY!=='true'||!active()||request.url!==ORIGIN+PATH||request.method!=='POST'||request.headers.get('origin')!==ORIGIN||!same(request.headers.get('x-release-747-cleanup'),env.CLEANUP_CONTROL)||!env.CLEANUP_SERVICE_CLIENT_ID)return deny();
 try{
  const gateway=createAccessProtectedGateway({workspaceOrigin:ORIGIN,teamOrigin:env.CLEANUP_ACCESS_TEAM_ORIGIN,audience:env.CLEANUP_ACCESS_AUD,fetchImpl,now,
   authorizeIdentity:claim=>claim.sub===''&&claim.common_name===env.CLEANUP_SERVICE_CLIENT_ID&&claim.type==='app',
   forward:async verified=>{if(!active()||!await empty(verified)||!active())return deny();try{return Response.json(await cleanupExactFixture(env.DB),{headers:{'cache-control':'private, no-store'}})}catch{return deny(409)}}});
  return await gateway.fetch(request);
 }catch{return deny()}
}
export default {fetch:handleCleanup};
