/** One protected CI invocation; uses only existing isolated D1/R2 via temporary
 * Wrangler remote bindings. No public listener, deploy or customer data. Live provider mode requires separate authorization.
 */
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {getPlatformProxy} from "wrangler";
import {rehearsePrivateStagingPdf} from "../server/ai-export-staging-pdf-acceptance.js";
import {qualifyPrivateDocumentRoute} from "./qualify-ai-export-private-document-route.mjs";
const account="ddd23cab31928a4bb3d4998df9b26d1d";
const database="ee6ddc6b-9de7-43f5-97e8-39442f1d1135";
const bucket="bw-ai-exports-staging";
const configPath=fileURLToPath(new URL("../cloudflare/wrangler.ai-export-remote-test.json",import.meta.url));
const config=JSON.parse(readFileSync(configPath,"utf8"));
assert.deepEqual(config,{name:"bw-general-ai-staging",account_id:account,compatibility_date:"2026-09-03",workers_dev:false,preview_urls:false,d1_databases:[{binding:"AI_EXPORT_DB",database_name:bucket,database_id:database,remote:true}],r2_buckets:[{binding:"EXPORTS",bucket_name:bucket,remote:true}]});
assert.equal(process.env.GITHUB_REPOSITORY,"adinosassist-stack/botswana-compliance-platform");
assert.equal(process.env.GITHUB_REF,"refs/heads/main");
assert.equal(process.env.GITHUB_ACTOR,"adinosassist-stack");
assert.equal(process.env.GITHUB_TRIGGERING_ACTOR,"adinosassist-stack");
assert.equal(process.env.GITHUB_RUN_ATTEMPT,"1");
assert.equal(process.env.GITHUB_EVENT_NAME,"workflow_dispatch");
assert.equal(process.env.EXPECTED_SHA,process.env.GITHUB_SHA);
assert.match(process.env.EXPECTED_SHA??"",/^[a-f0-9]{40}$/);
const liveMode=process.env.AUTHORIZATION==="REHEARSE_PRIVATE_LIVE_DOCUMENT_PROVIDER_STAGING_ONLY";
const routeMode=liveMode||process.env.AUTHORIZATION==="REHEARSE_PRIVATE_DOCUMENT_ROUTE_STAGING_ONLY";
if(liveMode)assert.ok(process.env.DOCK_STAGING_RESEARCH_OPENAI_KEY?.trim().length>20,"existing staging model credential required");
assert.ok(routeMode||process.env.AUTHORIZATION==="REHEARSE_PRIVATE_EXPORT_STAGING_ONLY");
assert.equal(process.env.CLOUDFLARE_ACCOUNT_ID,account);
const token=process.env.CLOUDFLARE_API_TOKEN,readToken=process.env.AI_EXPORT_STAGING_D1_READ_TOKEN;
assert.ok(token&&readToken&&token!==readToken,"separate proxy and read credentials required");
const root="https://api.cloudflare.com/client/v4/accounts/"+account;
async function api(path,{method="GET",body,credential=token}={}){
 const r=await fetch(root+path,{method,redirect:"error",headers:{Authorization:"Bearer "+credential,"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});
 if(!r.ok)throw Error("private_staging_inventory_http_"+r.status);
 const j=await r.json();if(j.success!==true)throw Error("private_staging_inventory_failed");
 return j.result;
}
const d1="/d1/database/"+database,r2="/r2/buckets/"+bucket;
async function countRows(){
 const result=await api(d1+"/query",{method:"POST",credential:readToken,body:{sql:"SELECT COUNT(*) AS n FROM ai_document_export_jobs"}});
 assert.equal(result.length,1);assert.equal(result[0].success,true);
 const n=result[0].results[0]?.n;assert.ok(Number.isSafeInteger(n)&&n>=0);
 return n;
}
async function verifyPrivate(){
 const managed=await api(r2+"/domains/managed"),custom=await api(r2+"/domains/custom");
 assert.equal(managed.enabled,false);assert.deepEqual(custom.domains,[]);
}
async function inventory(){
 const rows=await countRows(),objects=await api(r2+"/objects?per_page=1");
 if(routeMode){const d=await api(d1+"/query",{method:"POST",credential:readToken,body:{sql:"SELECT COUNT(*) AS n FROM ai_document_drafts_staging"}});assert.equal(d[0]?.success,true);assert.equal(d[0]?.results?.[0]?.n,0,"nonempty draft baseline");}
 assert.ok(Array.isArray(objects));assert.equal(rows,0,"nonempty export D1 baseline");assert.equal(objects.length,0,"nonempty export R2 baseline");
}
const db=await api(d1,{credential:readToken});assert.equal(db.uuid,database);assert.equal(db.name,bucket);
await verifyPrivate();await inventory();
let proxy;let ok=false;
try{
 proxy=await getPlatformProxy({configPath,remoteBindings:true,persist:false});
 const {AI_EXPORT_DB,EXPORTS}=proxy.env;
 // Independently observe the actual cloud row and blob while the synthetic
 // transaction is live; mocked or accidentally local-only bindings cannot pass.
 if(routeMode){
  const query=async(sql,params)=>{const result=await api(d1+"/query",{method:"POST",credential:readToken,body:{sql,params}});assert.equal(result[0]?.success,true);return result[0].results;};
  const evidence=await qualifyPrivateDocumentRoute({db:AI_EXPORT_DB,objects:EXPORTS,
   ...(liveMode?{liveProvider:true,modelKey:process.env.DOCK_STAGING_RESEARCH_OPENAI_KEY}:{}),
   observeDraft:async({tenantId,actorId,conversationId,messageId})=>{
    const rows=await query("SELECT COUNT(*) AS n FROM ai_document_drafts_staging WHERE tenant_id=? AND actor_id=? AND conversation_id=? AND message_id=?",[tenantId,actorId,conversationId,messageId]);assert.equal(rows[0]?.n,1);
   },
   observeExport:async({id,tenantId,actorId})=>{
    const rows=await query("SELECT COUNT(*) AS n FROM ai_document_export_jobs WHERE id=? AND tenant_id=? AND actor_id=?",[id,tenantId,actorId]);assert.equal(rows[0]?.n,1);
   },
   observeObject:async key=>{const records=await api(r2+"/objects?per_page=2&prefix="+encodeURIComponent(key));assert.ok(Array.isArray(records)&&records.length===1&&records[0].key===key);}
  });
  assert.equal(evidence.ok,true);ok=true;console.log(JSON.stringify(evidence));
 }else{
 let sawRow=false,sawObject=false;
 const verifiedDb={
  prepare(sql){
   const prepared=AI_EXPORT_DB.prepare(sql);
   return {
    bind(...params){
     const bound=prepared.bind(...params);
     return {
      first:()=>bound.first(),
      async run(){
       const res=await bound.run();
       if(sql.startsWith("INSERT INTO")&&res.success){
        assert.equal(await countRows(),1);
        sawRow=true;
       }
       return res;
      }
     };
    }
   };
  }
 };
 const verifiedR2={
  put:async(key,body,options)=>{const res=await EXPORTS.put(key,body,options);const records=await api(r2+"/objects?per_page=2&prefix="+encodeURIComponent(key));assert.ok(Array.isArray(records)&&records.length===1&&records[0].key===key,"remote object not observed");sawObject=true;return res},
  get:key=>EXPORTS.get(key),head:key=>EXPORTS.head(key),delete:key=>EXPORTS.delete(key)
 };
 const result=await rehearsePrivateStagingPdf({authorized:true,env:{APP_ENV:"staging",AI_EXPORT_STAGING_ACCEPTANCE_ENABLED:"true",AI_EXPORT_STAGING_DATABASE_ID:database,AI_EXPORT_STAGING_BUCKET:bucket,AI_EXPORT_DB:verifiedDb,EXPORTS:verifiedR2}});
 assert.equal(result.ok,true,result.reason);assert.ok(sawRow&&sawObject,"remote storage not independently witnessed");ok=true;
 }
}finally{
 if(proxy)await proxy.dispose();
 await inventory();await verifyPrivate();
}
assert.ok(ok);
console.log(JSON.stringify({ok:true,actualD1:true,actualPrivateR2:true,remoteRowObserved:true,remoteObjectObserved:true,syntheticCleanup:true,privateRouteRehearsed:routeMode,liveProviderVerified:liveMode,customerRoute:false,productionReady:false}));
