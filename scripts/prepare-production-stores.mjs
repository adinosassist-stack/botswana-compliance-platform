import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

export const ACCOUNT='ddd23cab31928a4bb3d4998df9b26d1d';
export const CORE='8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce';
export const STORE='bw-ai-exports-production';
export const RECOVERY_DB='d0d6f2b3-6aec-4b72-8a56-dff8de90b9b5';
const RECOVERY_SOURCE='3329640b0de277bef13939ddd459e02135cd5d61';
const RECOVERY_RECEIPT_HASH='ed8cba71b12597062d5a389769941e7c15940db2f670e39db1c0c5dbad7262df';
const RECOVERY_STEPS=['read_only_preflight','database_creation_requested','database_created','bucket_creation_requested','bucket_created','private_bucket_and_backstop_verified'];
export const BASELINE='2af7ebaa-ba39-4fc4-8c4d-3e9906d3d2a5';
export const SQL_HASHES={vendor:'b9a39e3caede4c27b2eeb5bd1309dd0f68e6a726acd0c5fdefa300e9511ce47d',ai:'b6c81a56bea6fee2d454f08d6f97418e67d14350069b91dbfab5b9e3e914d398'};
const forbiddenIds=new Set([CORE,'ee6ddc6b-9de7-43f5-97e8-39442f1d1135','f962cc50-9cdb-4a20-a6ad-1b378c39f6ad','c63255cf-c589-4f6b-99c7-2d2e437566b5','812f9021-890b-41e6-8fa1-6001f90a9b53']);
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const must=(value,code)=>{if(!value)throw Error('production_prepare_'+code)};
const hash=value=>createHash('sha256').update(value).digest('hex');
const inventorySql="SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name<>'_cf_METADATA' ORDER BY type,name";
const canonical=rows=>JSON.stringify(rows.map(r=>({type:r.type,name:r.name,sql:String(r.sql??'').replace(/\s+/g,' ').trim().replace(/;$/,'')})).sort((a,b)=>(a.type+'\0'+a.name).localeCompare(b.type+'\0'+b.name)));
// Cloudflare D1 initializes this exact service-owned table. Never exclude
// arbitrary _cf_* objects or a user-created table with a different definition.
const cfKv={type:'table',name:'_cf_KV',sql:'CREATE TABLE _cf_KV ( key TEXT PRIMARY KEY, value BLOB ) WITHOUT ROWID'};
const aiInventorySql="SELECT type,name,sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*' ORDER BY type,name";
const normalizeKv=row=>({...row,sql:String(row.sql).replace(/\s+/g,' ').replace(/\(\s*/g,'( ').replace(/\s*\)/g,' )').trim()});
function applicationInventory(rows,requireSystem){
  const system=rows.filter(r=>r.name==='_cf_KV');
  must(system.length<=1&&(!requireSystem||system.length===1)&&system.every(r=>canonical([normalizeKv(r)])===canonical([cfKv])),'unexpected_system_schema');
  return rows.filter(r=>r.name!=='_cf_KV');
}
function validateRecovery(receipt){
  must(receipt?.operation==='prepare-production-stores'&&receipt.source===RECOVERY_SOURCE&&receipt.activation===false&&receipt.prepared===false&&receipt.workerVersion===BASELINE&&receipt.aiDatabase===RECOVERY_DB&&receipt.bucket===STORE&&JSON.stringify(receipt.steps)===JSON.stringify(RECOVERY_STEPS)&&receipt.sqlHashes?.ai===SQL_HASHES.ai&&receipt.sqlHashes?.vendor===SQL_HASHES.vendor&&/^[a-f0-9]{64}$/.test(receipt.coreInventory??'')&&typeof receipt.coreBookmark==='string'&&receipt.coreBookmark.length>0,'recovery_receipt');
}
const vendorRows=rows=>rows.filter(r=>r.name.startsWith('vendor_retail_'));
const otherRows=rows=>rows.filter(r=>!r.name.startsWith('vendor_retail_'));
const required={memberships:['tenant_id','user_id','role','status'],operating_locations:['id','tenant_id','name','active'],finance_customers:['id','tenant_id','status'],finance_invoices:['id','tenant_id','customer_id','total_minor','currency','status']};

export function qualifySchemas({vendor,ai}){
  must(hash(vendor)===SQL_HASHES.vendor&&hash(ai)===SQL_HASHES.ai,'sql_digest');
  const db=new DatabaseSync(':memory:');
  try{
    db.exec('PRAGMA foreign_keys=ON;'+Object.entries(required).map(([table,cols])=>'CREATE TABLE '+table+'('+cols.map(c=>c+' TEXT').join(',')+');').join(''));
    db.exec(vendor);const expectedVendor=vendorRows(db.prepare(inventorySql).all());
    must(expectedVendor.length===8,'vendor_objects');
    const before=new Set(db.prepare(inventorySql).all().map(r=>r.name));
    db.exec(ai);const expectedAi=db.prepare(inventorySql).all().filter(r=>!before.has(r.name));
    must(expectedAi.length===14,'ai_objects');
    return {vendor:canonical(expectedVendor),ai:canonical(expectedAi)};
  }finally{db.close()}
}

// Only the protected production job calls this. No Worker upload/binding,
// provider request, business-row edit, DROP or automatic recovery is supported.
export async function prepareProductionStores({api,assertCurrent,sql,priorReceipt,report=()=>{}}){
  must(typeof api==='function'&&typeof assertCurrent==='function','adapters');
  if(priorReceipt!==undefined)validateRecovery(priorReceipt);
  const recovering=priorReceipt!==undefined;
  const expected=qualifySchemas(sql),base='/accounts/'+ACCOUNT;
  const receipt={operation:recovering?'recover-production-stores':'prepare-production-stores',activation:false,workerVersion:BASELINE,sqlHashes:SQL_HASHES,steps:[],prepared:false};
  const checkpoint=(step,values={})=>{receipt.steps.push(step);Object.assign(receipt,values);report(structuredClone(receipt))};
  const query=async(id,text,params=[])=>{
    const r=await api('POST',base+'/d1/database/'+id+'/query',{sql:text,params});
    must(Array.isArray(r)&&r.length>0&&r.every(x=>x.success===true),'query');
    return r.flatMap(x=>x.results??[]);
  };
  const live=async()=>{
    const d=await api('GET',base+'/workers/scripts/bw-compliance-os/deployments');
    const latest=(d.deployments??d)[0];
    must(latest?.versions?.length===1&&latest.versions[0].version_id===BASELINE&&latest.versions[0].percentage===100,'baseline_changed');
    const s=await api('GET',base+'/workers/scripts/bw-compliance-os/settings');
    const b=s.bindings??[],flag=name=>b.find(x=>x.name===name)?.text;
    must(b.some(x=>x.type==='d1'&&x.name==='DB'&&x.id===CORE),'core_binding');
    must(flag('THEBE_AI_EXPORTS_ENABLED')==='false'&&[undefined,'false'].includes(flag('THEBE_VENDOR_MODE_ENABLED')),'activation_enabled');
    must(!b.some(x=>['AI_EXPORT_DB','EXPORTS'].includes(x.name)||(recovering&&(x.id===RECOVERY_DB||x.bucket_name===STORE))),'export_already_bound');
  };
  const write=async(method,path,body)=>{
    if(recovering)must(method==='POST'&&((path===base+'/d1/database/'+RECOVERY_DB+'/query'&&body.sql===sql.ai)||(path===base+'/d1/database/'+CORE+'/query'&&body.sql===sql.vendor)),'recovery_write_scope');
    await assertCurrent();await live();return api(method,path,body)
  };
  const integrity=async id=>{
    const quick=await query(id,'PRAGMA quick_check');must(quick.length===1&&Object.values(quick[0])[0]==='ok','integrity');
    must((await query(id,'PRAGMA foreign_key_check')).length===0,'foreign_keys');
  };
  const bookmark=async id=>{const r=await api('GET',base+'/d1/database/'+id+'/time_travel/bookmark');must(typeof r.bookmark==='string'&&r.bookmark.length>0,'bookmark');return r.bookmark};
  const corePreflight=async()=>{
    const meta=await api('GET',base+'/d1/database/'+CORE);must(meta.uuid===CORE,'core_identity');
    for(const [table,columns] of Object.entries(required)){
      const rows=await query(CORE,'PRAGMA table_info('+table+')');must(columns.every(c=>rows.some(r=>r.name===c)),'prerequisites');
    }
    const rows=await query(CORE,inventorySql);must(vendorRows(rows).length===0,'vendor_not_absent');
    await integrity(CORE);return hash(canonical(otherRows(rows)));
  };
  const namesAbsent=async()=>{
    const d=await api('GET',base+'/d1/database?name='+STORE+'&per_page=1000');
    must(Array.isArray(d)&&d.length<1000&&!d.some(x=>x.name===STORE),'database_exists_or_inventory_incomplete');
    const b=await api('GET',base+'/r2/buckets?name_contains='+STORE+'&per_page=1000');
    must(Array.isArray(b.buckets)&&b.buckets.length<1000&&!b.buckets.some(x=>x.name===STORE),'bucket_exists_or_inventory_incomplete');
  };
  const privateBucket=async()=>{
    const managed=await api('GET',base+'/r2/buckets/'+STORE+'/domains/managed');
    const custom=await api('GET',base+'/r2/buckets/'+STORE+'/domains/custom');
    must(managed.enabled===false&&Array.isArray(custom.domains)&&custom.domains.length===0,'bucket_not_private');
  };
  const verifyRecoveryBucket=async()=>{
    const bucket=await api('GET',base+'/r2/buckets/'+STORE);
    must(bucket.name===STORE&&bucket.creation_date==='2026-12-31T20:01:40.132Z','recovery_bucket_identity');
    const managed=await api('GET',base+'/r2/buckets/'+STORE+'/domains/managed');
    must(managed.bucketId==='3108b6c5f6ae4be8b8a8ab470f112593','recovery_bucket_identity');
    const objects=await api('GET',base+'/r2/buckets/'+STORE+'/objects?limit=1');
    must(Array.isArray(objects)&&objects.length===0,'recovery_bucket_not_empty');
  };
  await assertCurrent();await live();
  if(!recovering)await namesAbsent();
  const coreInventory=await corePreflight(),coreBookmark=await bookmark(CORE);
  if(recovering)must(coreInventory===priorReceipt.coreInventory,'recovery_core_schema_changed');
  checkpoint('read_only_preflight',{coreInventory,coreBookmark});
  let aiId;
  const lifecycle={rules:[{id:'ai-export-orphan-backstop',enabled:true,conditions:{prefix:'ai-exports/'},deleteObjectsTransition:{condition:{type:'Age',maxAge:86400}},abortMultipartUploadsTransition:{condition:{type:'Age',maxAge:86400}}}]};
  if(recovering){
    aiId=RECOVERY_DB;
    const db=await api('GET',base+'/d1/database/'+aiId);
    must(db.uuid===aiId&&db.name===STORE&&db.created_at==='2026-12-31T20:01:38.858Z'&&db.num_tables===0,'recovery_database_identity');
    await verifyRecoveryBucket();await privateBucket();
    checkpoint('receipt_resources_reverified',{priorRun:53029690571,aiDatabase:aiId,bucket:STORE});
  }else{
    // A retry finding either exact name fails closed for receipt-based recovery.
    await namesAbsent();
    checkpoint('database_creation_requested');
    const created=await write('POST',base+'/d1/database',{name:STORE});
    aiId=String(created.uuid??'').toLowerCase();
    must(uuid.test(aiId)&&!forbiddenIds.has(aiId)&&created.name===STORE,'new_database_identity');
    checkpoint('database_created',{aiDatabase:aiId});
    const createdMeta=await api('GET',base+'/d1/database/'+aiId);must(createdMeta.uuid===aiId&&createdMeta.name===STORE,'database_readback');
    checkpoint('bucket_creation_requested');
    await write('POST',base+'/r2/buckets',{name:STORE});checkpoint('bucket_created',{bucket:STORE});
    await privateBucket();
    await write('PUT',base+'/r2/buckets/'+STORE+'/lifecycle',lifecycle);
  }
  const policy=await api('GET',base+'/r2/buckets/'+STORE+'/lifecycle');
  const rule=policy.rules?.[0];must(policy.rules?.length===1&&rule?.id===lifecycle.rules[0].id&&rule.enabled===true&&rule.conditions?.prefix==='ai-exports/'&&rule.deleteObjectsTransition?.condition?.type==='Age'&&rule.deleteObjectsTransition.condition.maxAge===86400&&rule.abortMultipartUploadsTransition?.condition?.type==='Age'&&rule.abortMultipartUploadsTransition.condition.maxAge===86400,'lifecycle_readback');
  checkpoint('private_bucket_and_backstop_verified');
  const meta=await api('GET',base+'/d1/database/'+aiId);must(meta.uuid===aiId&&meta.name===STORE,'database_readback');
  must(applicationInventory(await query(aiId,aiInventorySql),recovering).length===0,'new_database_not_empty');
  await integrity(aiId);checkpoint('new_database_recovery',{aiBookmark:await bookmark(aiId)});
  checkpoint('ai_schema_application_requested');
  await write('POST',base+'/d1/database/'+aiId+'/query',{sql:sql.ai});
  must(canonical(applicationInventory(await query(aiId,aiInventorySql),recovering))===expected.ai,'ai_schema_readback');
  for(const {name,type} of JSON.parse(expected.ai).filter(x=>x.type==='table')){
    const rows=await query(aiId,'SELECT count(*) n FROM '+name);must(rows[0]?.n===0,'ai_not_empty');
  }
  await integrity(aiId);checkpoint('ai_schema_verified');
  must(await corePreflight()===coreInventory,'core_schema_changed');
  if(recovering){await verifyRecoveryBucket();await privateBucket();}
  checkpoint('vendor_recovery',{vendorBookmark:await bookmark(CORE)});
  checkpoint('vendor_schema_application_requested');
  await write('POST',base+'/d1/database/'+CORE+'/query',{sql:sql.vendor});
  const after=await query(CORE,inventorySql);
  must(canonical(vendorRows(after))===expected.vendor&&hash(canonical(otherRows(after)))===coreInventory,'vendor_schema_readback');
  for(const name of ['vendor_retail_products','vendor_retail_events','vendor_retail_lines']){
    const rows=await query(CORE,'SELECT count(*) n FROM '+name);must(rows[0]?.n===0,'vendor_not_empty');
  }
  await integrity(CORE);await privateBucket();if(recovering)await verifyRecoveryBucket();await assertCurrent();await live();
  receipt.prepared=true;checkpoint('prepared_features_off');return receipt;
}

async function cli(){
  const e=process.env;
  must(e.GITHUB_ACTIONS==='true'&&e.GITHUB_EVENT_NAME==='workflow_dispatch'&&e.GITHUB_REF==='refs/heads/main'&&e.GITHUB_RUN_ATTEMPT==='1'&&e.GITHUB_ACTOR==='adinosassist-stack'&&e.GITHUB_TRIGGERING_ACTOR===e.GITHUB_ACTOR,'protected_dispatch');
  must(e.GITHUB_REPOSITORY==='adinosassist-stack/botswana-compliance-platform'&&e.PRODUCTION_PREPARE_CONFIRMATION==='RECOVER_PRODUCTION_STORES_FEATURES_OFF','operation_confirmation');
  must(e.CLOUDFLARE_ACCOUNT_ID===ACCOUNT&&e.CLOUDFLARE_API_TOKEN?.trim()&&/^[a-f0-9]{40}$/.test(e.EXPECTED_SHA??'')&&e.EXPECTED_SHA===e.GITHUB_SHA,'configuration');
  const assertCurrent=async()=>{const sha=execFileSync('gh',['api','repos/adinosassist-stack/botswana-compliance-platform/branches/main','--jq','.commit.sha'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();must(sha===e.EXPECTED_SHA,'main_changed')};
  const api=async(method,path,body)=>{
    const response=await fetch('https://api.cloudflare.com/client/v4'+path,{method,headers:{authorization:'Bearer '+e.CLOUDFLARE_API_TOKEN,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});
    let result;try{result=await response.json()}catch{throw Error('production_prepare_response')}
    must(response.ok&&result.success===true,'http_'+response.status);return result.result;
  };
  const sql={vendor:readFileSync('db/drafts/vendor-retail-phase0.sql','utf8'),ai:readFileSync('docs/ai-export-production-schema-candidate.sql','utf8')};
  const priorBytes=readFileSync(e.RUNNER_TEMP+'/thebe-prior-production-store-receipt.json');
  must(hash(priorBytes)===RECOVERY_RECEIPT_HASH,'recovery_receipt_digest');
  const priorReceipt=JSON.parse(priorBytes);
  const result=await prepareProductionStores({api,assertCurrent,sql,priorReceipt,report:receipt=>writeFileSync(e.RUNNER_TEMP+'/thebe-production-store-receipt.json',JSON.stringify({...receipt,source:e.GITHUB_SHA},null,2),{mode:0o600})});
  console.log(JSON.stringify({prepared:result.prepared,activation:false,workerVersion:BASELINE}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)cli().catch(error=>{
  console.error(/^production_prepare_[a-z0-9_]+$/.test(error.message)?error.message:'production_prepare_failed_redacted');process.exitCode=1;
});
