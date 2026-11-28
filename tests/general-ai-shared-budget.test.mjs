import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {splitSqliteMigrationStatements} from '../scripts/sqlite-migration-statements.mjs';
import {handleGeneralAiRoute} from '../cloudflare/src/general-ai-route.js';
import {generalAiBudgetProfileReady,requiresGeneralAiSharedBudget,reserveGeneralAiSharedBudget,
 GENERAL_AI_BUDGET_MODEL} from '../cloudflare/src/general-ai-shared-budget.js';
const schema=readFileSync(new URL('../cloudflare/schema/general-ai-shared-budget.sql',import.meta.url),'utf8');
const auth={user_id:'u',tenant_id:'tenant-a',csrf_token:'csrf'};
const request=(question='Explain photosynthesis')=>new Request('https://thebedesk.com/api/ai/general',{
 method:'POST',headers:{origin:'https://thebedesk.com','x-csrf-token':'csrf','content-type':'application/json'},body:JSON.stringify({question})});
const profile=DB=>({APP_ENV:'production',PUBLIC_ORIGIN:'https://thebedesk.com',DB,
 THEBE_GENERAL_AI_ENABLED:'true',THEBE_GENERAL_AI_RESEARCH_ENABLED:'true',
 THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:'true',THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD:'10000000',
 THEBE_GENERAL_AI_MODEL:GENERAL_AI_BUDGET_MODEL,THEBE_GENERAL_AI_RESEARCH_PROVIDER:'openai',
 OPENAI_API_KEY:'synthetic-offline-key',GENERAL_AI_RATE_LIMITER:{limit:async()=>({success:true})}});
async function fixture(t){
 const mf=new Miniflare(convertV4MiniflareOptions({modules:true,
 script:"export default {fetch(){return new Response('isolated')}}",compatibilityDate:'2026-09-03',d1Databases:{DB:'general-ai-isolated-budget'}}));
 t.after(()=>mf.dispose());
 const DB=await mf.getD1Database('DB');
 for(const sql of splitSqliteMigrationStatements(schema))await DB.prepare(sql).run();
 return DB;
}
const reserve=(DB,kind='chat',requestId=crypto.randomUUID())=>reserveGeneralAiSharedBudget(DB,{requestId,kind});
const totals=DB=>DB.prepare('SELECT sum(reserved_micro_usd) AS reserved FROM general_ai_global_monthly_budget').first();
test('production cannot disable the shared guard by omitting its opt-in',()=>{
 assert.equal(requiresGeneralAiSharedBudget({},'https://thebedesk.com'),true);
 assert.equal(requiresGeneralAiSharedBudget({APP_ENV:'production'},'https://other.example'),true);
 const e=profile({prepare(){}}),now=Date.parse('2026-11-28T00:00:00Z');
 assert.equal(generalAiBudgetProfileReady(e,now),true);
 for(const patch of [{DB:null},{THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:'false'},
  {THEBE_GENERAL_AI_MODEL:'arbitrary-model'},{THEBE_GENERAL_AI_RESEARCH_PROVIDER:'brave'},
  {THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD:'20000000'}])
  assert.equal(generalAiBudgetProfileReady({...e,...patch},now),false);
 assert.equal(generalAiBudgetProfileReady(e,Date.parse('2027-01-01T00:00:00Z')),false);
});
test('real D1: concurrent chat and research share exactly US$10 and cannot overspend',async t=>{
 const DB=await fixture(t);
 const results=await Promise.allSettled(Array.from({length:125},(_,i)=>reserve(DB,i%2?'chat':'research')));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,100);
 assert.equal(results.filter(r=>r.status==='rejected').length,25);
 assert.equal((await totals(DB)).reserved,10_000_000);
 assert.equal((await DB.prepare('SELECT count(*) AS n FROM general_ai_global_reservation').first()).n,100);
 await assert.rejects(()=>reserve(DB));
});
test('real D1: retries, invalid periods and resets cannot free or duplicate reservations',async t=>{
 const DB=await fixture(t),id=crypto.randomUUID();
 await reserve(DB,'chat',id);
 await assert.rejects(()=>reserve(DB,'research',id));
 assert.equal((await totals(DB)).reserved,100000);
 for(const sql of [
  "UPDATE general_ai_global_monthly_budget SET reserved_micro_usd=0",
  "UPDATE general_ai_global_monthly_budget SET limit_micro_usd=20000000",
  "DELETE FROM general_ai_global_monthly_budget",
  "DELETE FROM general_ai_global_reservation",
  "UPDATE general_ai_global_reservation SET kind='research'",
  "INSERT INTO general_ai_global_reservation VALUES ('bad','2000-01',100000,'chat',CURRENT_TIMESTAMP)"
 ])await assert.rejects(()=>DB.prepare(sql).run());
 assert.equal((await totals(DB)).reserved,100000);
 // A previous exhausted month does not consume this month's allowance.
 await DB.prepare("INSERT INTO general_ai_global_monthly_budget VALUES ('2000-01',10000000,10000000)").run();
 await reserve(DB);
 assert.equal((await DB.prepare("SELECT reserved_micro_usd AS n FROM general_ai_global_monthly_budget WHERE period=strftime('%Y-%m','now')").first()).n,200000);
 // Reapplying the additive migration preserves every reservation.
 for(const sql of splitSqliteMigrationStatements(schema))await DB.prepare(sql).run();
 assert.equal((await totals(DB)).reserved,10200000);
});
test('route: all tenants and founder share cap; provider failures remain charged; exhausted makes no network call',async t=>{
 const DB=await fixture(t),env=profile(DB),original=globalThis.fetch;let calls=0;
 t.after(()=>{globalThis.fetch=original});
 globalThis.fetch=async(url,options)=>{
  calls++;assert.equal(options.redirect,'manual');
  const body=JSON.parse(options.body);assert.equal(body.model,GENERAL_AI_BUDGET_MODEL);
  if(url.endsWith('/responses')){
   assert.equal(body.max_tool_calls,1);assert.equal(body.max_output_tokens,1200);
   return Response.json({status:'completed',output:[{type:'web_search_call',status:'completed'},
    {type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'A sourced answer.',
     annotations:[{type:'url_citation',url:'https://example.com/report',title:'Report'}]}]}]});
  }
  if(calls===3)throw Error('ambiguous timeout');
  return Response.json({choices:[{message:{content:'A general answer.'}}]});
 };
 for(const [question,tenant] of [['Explain photosynthesis','tenant-a'],['Search the web for the latest Botswana news','tenant-b'],['Explain gravity','founder']]){
  const response=await handleGeneralAiRoute({request:request(question),path:'/api/ai/general',env,
   auth:{...auth,tenant_id:tenant,is_founder:tenant==='founder'}});
  assert.equal(response.status,tenant==='founder'?503:200);
 }
 assert.equal(calls,3);assert.equal((await totals(DB)).reserved,300000);
 await Promise.all(Array.from({length:97},()=>reserve(DB)));
 const r=await handleGeneralAiRoute({request:request(),path:'/api/ai/general',env,auth});
 assert.equal(r.status,429);assert.equal(calls,3);
});
test('route: missing migration, bad profile and absent limiter fail before provider',async t=>{
 const original=globalThis.fetch;let calls=0;t.after(()=>{globalThis.fetch=original});
 globalThis.fetch=async()=>{calls++;throw Error('must not call')};
 for(const patch of [{DB:{prepare(){throw Error('missing schema')}}},
  {THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:'false'},{THEBE_GENERAL_AI_MODEL:'unpriced-model'},
  {GENERAL_AI_RATE_LIMITER:undefined}]){
  const r=await handleGeneralAiRoute({request:request(),path:'/api/ai/general',env:{...profile({prepare(){}}),...patch},auth});
  assert.ok([429,503].includes(r.status));
 }
 assert.equal(calls,0);
});
