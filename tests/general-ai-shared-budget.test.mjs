import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {splitSqliteMigrationStatements} from '../scripts/sqlite-migration-statements.mjs';
import {handleGeneralAiRoute} from '../cloudflare/src/general-ai-route.js';
import {generalAiBudgetProfileReady,requiresGeneralAiSharedBudget,reserveGeneralAiSharedBudget,
 GENERAL_AI_BUDGET_MODEL,GENERAL_AI_LUNA_MODEL,generalAiLunaSettlementReady,generalAiConfirmedCharge,settleGeneralAiSharedBudget} from '../cloudflare/src/general-ai-shared-budget.js';
const settlement=readFileSync(new URL('../cloudflare/schema/general-ai-shared-budget-settlement.sql',import.meta.url),'utf8');
const lunaSettlement=readFileSync(new URL('../cloudflare/schema/general-ai-luna-settlement.sql',import.meta.url),'utf8');
const schema=readFileSync(new URL('../cloudflare/schema/general-ai-shared-budget.sql',import.meta.url),'utf8');
const auth={user_id:'u',tenant_id:'tenant-a',csrf_token:'csrf'};
const request=(question='Explain photosynthesis')=>new Request('https://thebedesk.com/api/ai/general',{
 method:'POST',headers:{origin:'https://thebedesk.com','x-csrf-token':'csrf','content-type':'application/json'},body:JSON.stringify({question})});
const profile=DB=>({APP_ENV:'production',PUBLIC_ORIGIN:'https://thebedesk.com',DB,
 THEBE_GENERAL_AI_ENABLED:'true',THEBE_GENERAL_AI_RESEARCH_ENABLED:'true',
 THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:'true',THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD:'10000000',
 THEBE_GENERAL_AI_MODEL:GENERAL_AI_BUDGET_MODEL,THEBE_GENERAL_AI_RESEARCH_PROVIDER:'openai',
 OPENAI_API_KEY:'synthetic-offline-key',GENERAL_AI_RATE_LIMITER:{limit:async()=>({success:true})}});
async function fixture(t,{settle=true,luna=false}={}){
 const mf=new Miniflare(convertV4MiniflareOptions({modules:true,
 script:"export default {fetch(){return new Response('isolated')}}",compatibilityDate:'2026-09-03',d1Databases:{DB:'general-ai-isolated-budget'}}));
 t.after(()=>mf.dispose());
 const DB=await mf.getD1Database('DB');
 for(const sql of splitSqliteMigrationStatements(schema))await DB.prepare(sql).run();
 if(settle)await DB.batch(splitSqliteMigrationStatements(settlement).map(sql=>DB.prepare(sql)));
 if(luna)await DB.batch(splitSqliteMigrationStatements(lunaSettlement).map(sql=>DB.prepare(sql)));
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
 // Price review renewed on 2026-12-29, but never through model retirement.
 assert.equal(generalAiBudgetProfileReady(e,Date.parse('2027-01-01T00:00:00Z')),true);
 assert.equal(generalAiBudgetProfileReady(e,Date.parse('2027-01-12T23:59:59.999Z')),true);
 assert.equal(generalAiBudgetProfileReady(e,Date.parse('2027-01-13T00:00:00Z')),false);
 assert.equal(generalAiBudgetProfileReady(e,Date.parse('2027-01-14T00:00:00Z')),false);
 assert.equal(generalAiBudgetProfileReady(e,NaN),false);
});
test('route: renewal permits chat and research at old cutoff; renewed expiry denies before reserve or provider',async t=>{
 const DB=await fixture(t),env=profile(DB),original=globalThis.fetch;let calls=0;
 t.after(()=>{globalThis.fetch=original});
 globalThis.fetch=async(url)=>{
  calls++;
  if(url.endsWith('/responses'))return Response.json({status:'completed',usage:{input_tokens:100,output_tokens:300},output:[
   {type:'web_search_call',status:'completed'},
   {type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'Sourced answer',
    annotations:[{type:'url_citation',url:'https://example.com/report',title:'Report'}]}]}]});
  return Response.json({choices:[{message:{content:'Answer'}}],usage:{prompt_tokens:100,completion_tokens:300}});
 };
 let now=Date.parse('2027-01-01T00:00:00Z');
 const clock=t.mock.method(Date,'now',()=>now);
 try{
  for(const question of ['Explain photosynthesis','Search the web for the latest Botswana news']){
   const response=await handleGeneralAiRoute({request:request(question),path:'/api/ai/general',env,auth});
   assert.equal(response.status,200);
  }
  assert.equal(calls,2);assert.equal((await totals(DB)).reserved,14240);
  now=Date.parse('2027-01-13T00:00:00Z');
  for(const question of ['Explain photosynthesis','Search the web for the latest Botswana news']){
   const response=await handleGeneralAiRoute({request:request(question),path:'/api/ai/general',env,auth});
   assert.equal(response.status,503);
   assert.equal((await response.json()).error,'ai_shared_budget_unavailable');
  }
  assert.equal(calls,2);assert.equal((await totals(DB)).reserved,14240);
 }finally{clock.mock.restore()}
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

test('route: confirmed provider usage reuses allowance beyond 100 successful requests',async t=>{
 const DB=await fixture(t),env=profile(DB),original=globalThis.fetch;let calls=0;
 t.after(()=>{globalThis.fetch=original});
 globalThis.fetch=async()=>{calls++;return Response.json({choices:[{message:{content:'An answer.'}}],
  usage:{prompt_tokens:100,completion_tokens:300,prompt_tokens_details:{cached_tokens:0}}})};
 for(let i=0;i<105;i++){
  const r=await handleGeneralAiRoute({request:request(),path:'/api/ai/general',env,auth});
  assert.equal(r.status,200,`request ${i+1}`);
 }
 // 100*0.4 + 300*1.6 = 520 microdollars/request; not US$0.10.
 assert.equal(calls,105);assert.equal((await totals(DB)).reserved,54600);
});
const usage={provider:'openai',model:GENERAL_AI_BUDGET_MODEL,usageKnown:true,inputTokens:100,outputTokens:300};
const settle=(DB,requestId,kind='chat',u=usage)=>settleGeneralAiSharedBudget(DB,{requestId,kind,usage:u});
test('confirmed charge rounds up and includes search fee and full search-token block',()=>{
 assert.equal(generalAiConfirmedCharge(usage,'chat'),520);
 assert.equal(generalAiConfirmedCharge({...usage,searchCalls:1},'research'),13720);
 assert.equal(generalAiConfirmedCharge({...usage,inputTokens:1,outputTokens:1},'chat'),2);
 for(const patch of [{usageKnown:false},{provider:'other'},{model:'unpriced'},{inputTokens:-1},
  {inputTokens:0},{inputTokens:1.1},{inputTokens:NaN},{inputTokens:1047577},{inputTokens:1000000},
  {outputTokens:1201},{outputTokens:0},{outputTokens:null}])
  assert.equal(generalAiConfirmedCharge({...usage,...patch},'chat'),null);
 for(const searchCalls of [undefined,0,2,'1'])assert.equal(generalAiConfirmedCharge({...usage,searchCalls},'research'),null);
});
test('real D1: concurrent settlement replays release unused quota exactly once and cannot mutate audit records',async t=>{
 const DB=await fixture(t),id=crypto.randomUUID();await reserve(DB,'chat',id);
 const results=await Promise.allSettled(Array.from({length:20},()=>settle(DB,id)));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal((await totals(DB)).reserved,520);
 assert.equal((await DB.prepare('SELECT count(*) n FROM general_ai_global_settlement').first()).n,1);
 for(const sql of ["UPDATE general_ai_global_monthly_budget SET reserved_micro_usd=0",
  "UPDATE general_ai_global_settlement SET charged_micro_usd=1",'DELETE FROM general_ai_global_settlement'])
  await assert.rejects(()=>DB.prepare(sql).run());
 const researchId=crypto.randomUUID();await reserve(DB,'research',researchId);
 await assert.rejects(()=>settle(DB,researchId,'chat'));
 await assert.rejects(()=>settle(DB,crypto.randomUUID()));
 await assert.rejects(()=>DB.prepare(`INSERT INTO general_ai_global_settlement
  (request_id,model,input_tokens,output_tokens,search_calls,charged_micro_usd) VALUES (?,?,100,300,1,1)`)
  .bind(researchId,GENERAL_AI_BUDGET_MODEL).run());
 assert.equal((await totals(DB)).reserved,100520);
 await settle(DB,researchId,'research',{...usage,searchCalls:1});
 assert.equal((await totals(DB)).reserved,14240);
});
test('real D1: new reservations cannot race past US$10 after quota is released',async t=>{
 const DB=await fixture(t),ids=Array.from({length:100},()=>crypto.randomUUID());
 await Promise.all(ids.map(id=>reserve(DB,'chat',id)));
 await Promise.all(ids.slice(0,2).map(id=>settle(DB,id)));
 const results=await Promise.allSettled(Array.from({length:30},()=>reserve(DB)));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal((await totals(DB)).reserved,9901040);
});
test('real D1: atomic migration preserves reservations, rolls back on failure and is repeatable',async t=>{
 const DB=await fixture(t,{settle:false}),id=crypto.randomUUID();await reserve(DB,'chat',id);
 const statements=splitSqliteMigrationStatements(settlement).map(sql=>DB.prepare(sql));
 await assert.rejects(()=>DB.batch([...statements,DB.prepare('SELECT missing FROM deliberately_absent')]));
 assert.equal((await totals(DB)).reserved,100000);
 assert.equal((await DB.prepare("SELECT count(*) n FROM sqlite_master WHERE name='general_ai_global_settlement'").first()).n,0);
 await reserve(DB);
 await DB.batch(statements);await settle(DB,id);
 assert.equal((await totals(DB)).reserved,100520);
 await DB.batch(statements);
 assert.equal((await totals(DB)).reserved,100520);
});
test('real D1: late settlement affects the original month only',async t=>{
 const DB=await fixture(t),id=crypto.randomUUID();await reserve(DB);
 // Fixture-only historical row. Restore the period guard atomically before use.
 await DB.batch([
  DB.prepare('DROP TRIGGER general_ai_global_reserve'),
  DB.prepare("INSERT INTO general_ai_global_monthly_budget(period) VALUES ('2000-01')"),
  DB.prepare("INSERT INTO general_ai_global_reservation(request_id,period,amount_micro_usd,kind) VALUES (?,'2000-01',100000,'chat')").bind(id),
  ...splitSqliteMigrationStatements(settlement).map(sql=>DB.prepare(sql))
 ]);
 await settle(DB,id);
 assert.equal((await DB.prepare("SELECT reserved_micro_usd n FROM general_ai_global_monthly_budget WHERE period='2000-01'").first()).n,520);
 assert.equal((await DB.prepare("SELECT reserved_micro_usd n FROM general_ai_global_monthly_budget WHERE period=strftime('%Y-%m','now')").first()).n,100000);
});
test('route: uncertain usage, provider errors and missing settlement schema retain full reservations',async t=>{
 const DB=await fixture(t),env=profile(DB),original=globalThis.fetch;t.after(()=>{globalThis.fetch=original});
 const cases=[{usage:undefined},{usage:{prompt_tokens:0,completion_tokens:0}},
  {usage:{prompt_tokens:100,completion_tokens:300},status:'error'},
  {usage:{prompt_tokens:100,completion_tokens:300},empty:true},
  {usage:{prompt_tokens:100,completion_tokens:1300}}];
 for(const item of cases){
  globalThis.fetch=async()=>item.status==='error'?new Response('failed',{status:503}):Response.json({
   choices:[{message:{content:item.empty?'':'Answer'}}],usage:item.usage});
  await handleGeneralAiRoute({request:request(),path:'/api/ai/general',env,auth});
 }
 assert.equal((await totals(DB)).reserved,500000);
 const oldDB=await fixture(t,{settle:false});
 globalThis.fetch=async()=>Response.json({choices:[{message:{content:'Answer'}}],usage:{prompt_tokens:100,completion_tokens:300}});
 const r=await handleGeneralAiRoute({request:request(),path:'/api/ai/general',env:profile(oldDB),auth});
 assert.equal(r.status,200);assert.equal((await totals(oldDB)).reserved,100000);
});
test('route: research settles once with search fees; malformed multi-search response retains reserve',async t=>{
 const DB=await fixture(t),env=profile(DB),original=globalThis.fetch;t.after(()=>{globalThis.fetch=original});
 for(const searchCalls of [1,2]){
  globalThis.fetch=async()=>Response.json({status:'completed',usage:{input_tokens:100,output_tokens:300},output:[
   ...Array.from({length:searchCalls},()=>({type:'web_search_call',status:'completed'})),
   {type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'Answer',
    annotations:[{type:'url_citation',url:'https://example.com/report',title:'Report'}]}]}]});
  const r=await handleGeneralAiRoute({request:request('Search the web for the latest news'),path:'/api/ai/general',env,auth});
  assert.equal(r.status,200);
 }
 assert.equal((await totals(DB)).reserved,113720);
});

const lunaProfile=DB=>({...profile(DB),THEBE_GENERAL_AI_MODEL:GENERAL_AI_LUNA_MODEL,THEBE_GENERAL_AI_LUNA_PROFILE_ENABLED:'true'});
const lunaUsage=(patch={})=>({provider:'openai',model:GENERAL_AI_LUNA_MODEL,usageKnown:true,inputTokens:2000,outputTokens:500,...patch});
const legacyUsage={provider:'openai',model:GENERAL_AI_BUDGET_MODEL,usageKnown:true,inputTokens:2000,outputTokens:500};
const reserveLuna=(DB,kind='chat',requestId=crypto.randomUUID())=>reserveGeneralAiSharedBudget(DB,{requestId,kind,model:GENERAL_AI_LUNA_MODEL});

test('Luna profile: explicit opt-in, exact model, standard OpenAI, existing shared cap and reviewed expiry',()=>{
 const env=lunaProfile({prepare(){}});
 assert.equal(generalAiBudgetProfileReady(env,Date.parse('2027-01-14T00:00:00Z')),true);
 assert.equal(generalAiBudgetProfileReady(env,Date.parse('2027-02-01T00:00:00Z')),false);
 for(const patch of [
  {THEBE_GENERAL_AI_LUNA_PROFILE_ENABLED:'false'}, {THEBE_GENERAL_AI_MODEL:'gpt-6-luna-latest'},
  {THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:'false'}, {THEBE_GENERAL_AI_MODEL_PROVIDER:'workers-ai'},
  {THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD:'20000000'}, {THEBE_GENERAL_AI_RESEARCH_PROVIDER:'brave'}
 ])assert.equal(generalAiBudgetProfileReady({...env,...patch},Date.parse('2027-01-14T00:00:00Z')),false);
 assert.equal(requiresGeneralAiSharedBudget({THEBE_GENERAL_AI_MODEL:GENERAL_AI_LUNA_MODEL},'https://staging.example'),true);
 assert.equal(generalAiConfirmedCharge(lunaUsage(),'chat'),450);
 assert.equal(generalAiConfirmedCharge(lunaUsage({searchCalls:1}),'research'),23250);
 assert.equal(generalAiConfirmedCharge(lunaUsage({inputTokens:128000,outputTokens:1200,searchCalls:1}),'research'),36200);
 for(const patch of [{inputTokens:128001},{outputTokens:1201},{usageKnown:false},{model:'arbitrary-model'},{searchCalls:1}])
  assert.equal(generalAiConfirmedCharge(lunaUsage(patch),'chat'),null);
 assert.equal(generalAiConfirmedCharge(lunaUsage({searchCalls:2}),'research'),null);
 assert.equal(generalAiConfirmedCharge(legacyUsage,'chat'),1600);
});

test('Luna migration: existing history, exact model reservation, no double settlements, rollback compatibility',async t=>{
 const DB=await fixture(t);
 const old=crypto.randomUUID();await reserve(DB,'chat',old);
 await settleGeneralAiSharedBudget(DB,{requestId:old,kind:'chat',usage:legacyUsage});
 assert.equal((await totals(DB)).reserved,1600);
 assert.equal(await generalAiLunaSettlementReady(lunaProfile(DB)),false);
 await DB.batch(splitSqliteMigrationStatements(lunaSettlement).map(sql=>DB.prepare(sql)));
 assert.equal(await generalAiLunaSettlementReady(lunaProfile(DB)),true);
 assert.equal((await totals(DB)).reserved,1600);
 const next=crypto.randomUUID();await reserveLuna(DB,'chat',next);
 await assert.rejects(()=>settleGeneralAiSharedBudget(DB,{requestId:next,kind:'chat',usage:legacyUsage}));
 await assert.rejects(()=>settleGeneralAiSharedBudget(DB,{requestId:old,kind:'chat',usage:lunaUsage()}));
 await settleGeneralAiSharedBudget(DB,{requestId:next,kind:'chat',usage:lunaUsage()});
 assert.equal((await totals(DB)).reserved,2050);
 await assert.rejects(()=>settleGeneralAiSharedBudget(DB,{requestId:next,kind:'chat',usage:lunaUsage()}));
 await assert.rejects(()=>settleGeneralAiSharedBudget(DB,{requestId:next,kind:'chat',usage:legacyUsage}));
 for(const sql of ["UPDATE general_ai_global_monthly_budget SET reserved_micro_usd=0",
  "DELETE FROM general_ai_global_luna_reservation","DELETE FROM general_ai_global_luna_settlement",
  "UPDATE general_ai_global_luna_settlement SET charged_micro_usd=1"])
  await assert.rejects(()=>DB.prepare(sql).run());
 const rollback=crypto.randomUUID();await reserve(DB,'research',rollback);
 await settleGeneralAiSharedBudget(DB,{requestId:rollback,kind:'research',usage:{...legacyUsage,searchCalls:1}});
 assert.equal((await totals(DB)).reserved,16850);
 await DB.batch(splitSqliteMigrationStatements(lunaSettlement).map(sql=>DB.prepare(sql)));
 assert.equal((await totals(DB)).reserved,16850);
 assert.equal(await generalAiLunaSettlementReady(lunaProfile(DB)),true);
});

test('Luna reservations share the existing US$10 cap, atomic tags, no duplicate IDs',async t=>{
 const DB=await fixture(t,{luna:true});
 const results=await Promise.allSettled(Array.from({length:110},(_,i)=>i%2?reserveLuna(DB):reserve(DB)));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,100);
 assert.equal((await totals(DB)).reserved,10000000);
 assert.equal((await DB.prepare('SELECT count(*) AS n FROM general_ai_global_reservation').first()).n,100);
 const tags=await DB.prepare('SELECT count(*) AS n FROM general_ai_global_luna_reservation').first();
 assert.ok(tags.n>0&&tags.n<100);
 await assert.rejects(()=>reserveLuna(DB));
});

test('Luna route blocks missing schema and disabled profile before reservation or provider',async t=>{
 const DB=await fixture(t),env=lunaProfile(DB),original=globalThis.fetch;let calls=0;
 t.after(()=>{globalThis.fetch=original});
 globalThis.fetch=async()=>{calls++;throw Error('must not call');};
 const clock=t.mock.method(Date,'now',()=>Date.parse('2027-01-14T00:00:00Z'));
 try{
  for(const e of [env,{...env,THEBE_GENERAL_AI_LUNA_PROFILE_ENABLED:'false'}]){
   const response=await handleGeneralAiRoute({request:request(),path:'/api/ai/general',env:e,auth});
   assert.equal(response.status,503);assert.equal((await response.json()).error,'ai_shared_budget_unavailable');
  }
  assert.equal(calls,0);
  assert.equal((await DB.prepare('SELECT count(*) AS n FROM general_ai_global_reservation').first()).n,0);
 }finally{clock.mock.restore()}
});

test('Luna route preserves chat and cited research, bounded model options, evidence and usage accounting',async t=>{
 const DB=await fixture(t,{luna:true}),env=lunaProfile(DB),original=globalThis.fetch;let calls=0;
 t.after(()=>{globalThis.fetch=original});
 globalThis.fetch=async(url,options)=>{
  calls++;const body=JSON.parse(options.body);
  assert.equal(options.redirect,'manual');assert.equal(body.model,GENERAL_AI_LUNA_MODEL);
  assert.equal(body.store,false);assert.equal(body.service_tier,'default');
  // The exact model reservation must precede the provider call.
  assert.equal((await DB.prepare('SELECT count(*) AS n FROM general_ai_global_luna_reservation').first()).n,calls);
  if(url.endsWith('/responses')){
   assert.equal(body.reasoning.effort,'low');assert.equal(body.max_tool_calls,1);assert.equal(body.max_output_tokens,1200);
   assert.deepEqual(body.tools,[{type:'web_search',search_context_size:'low'}]);assert.equal(body.tool_choice,'required');
   return Response.json({model:GENERAL_AI_LUNA_MODEL,service_tier:'default',status:'completed',
    usage:{input_tokens:2000,output_tokens:500},output:[{type:'web_search_call',status:'completed'},
     {type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'Sourced answer',
      annotations:[{type:'url_citation',url:'https://example.com/report',title:'Report'}]}]}]});
  }
  assert.equal(body.reasoning_effort,'none');assert.equal(body.max_completion_tokens,1200);
  assert.equal(body.max_tokens,undefined);assert.equal(body.temperature,undefined);assert.equal(body.tools,undefined);
  return Response.json({model:GENERAL_AI_LUNA_MODEL,service_tier:'default',choices:[{finish_reason:'stop',message:{content:'Answer'}}],
   usage:{prompt_tokens:2000,completion_tokens:500}});
 };
 const clock=t.mock.method(Date,'now',()=>Date.parse('2027-01-14T00:00:00Z'));
 try{
  const chat=await handleGeneralAiRoute({request:request(),path:'/api/ai/general',env,auth});
  assert.equal(chat.status,200);assert.equal((await chat.json()).answer,'Answer');
  const research=await handleGeneralAiRoute({request:request('Search the web for the latest Botswana news'),path:'/api/ai/general',env,auth});
  assert.equal(research.status,200);const result=await research.json();assert.equal(result.researchPerformed,true);
  assert.equal(result.citations[0].url,'https://example.com/report');
  assert.equal(calls,2);assert.equal((await totals(DB)).reserved,23700);
 }finally{clock.mock.restore()}
});

test('Luna ambiguous provider result fails closed and keeps the entire reservation without retry',async t=>{
 const DB=await fixture(t,{luna:true}),env=lunaProfile(DB),original=globalThis.fetch;let calls=0;
 t.after(()=>{globalThis.fetch=original});
 globalThis.fetch=async()=>{calls++;return Response.json({model:'unexpected-snapshot',
  choices:[{finish_reason:'stop',message:{content:'Unconfirmed'}}],usage:{prompt_tokens:2000,completion_tokens:500}})};
 const clock=t.mock.method(Date,'now',()=>Date.parse('2027-01-14T00:00:00Z'));
 try{
  const response=await handleGeneralAiRoute({request:request(),path:'/api/ai/general',env,auth});
  assert.equal(response.status,503);assert.equal(calls,1);
  assert.equal((await totals(DB)).reserved,100000);
  assert.equal((await DB.prepare('SELECT count(*) AS n FROM general_ai_global_luna_settlement').first()).n,0);
 }finally{clock.mock.restore()}
});

test('Luna migration and reservation batch both roll back on failure',async t=>{
 const DB=await fixture(t);
 await assert.rejects(()=>reserveLuna(DB));
 assert.equal((await DB.prepare('SELECT count(*) AS n FROM general_ai_global_reservation').first()).n,0);
 const old=crypto.randomUUID();await reserve(DB,'chat',old);
 const steps=splitSqliteMigrationStatements(lunaSettlement).map(sql=>DB.prepare(sql));
 await assert.rejects(()=>DB.batch([...steps,DB.prepare('SELECT missing FROM deliberately_absent')]));
 assert.equal(await generalAiLunaSettlementReady(lunaProfile(DB)),false);
 assert.equal((await totals(DB)).reserved,100000);
 await settleGeneralAiSharedBudget(DB,{requestId:old,kind:'chat',usage:legacyUsage});
 assert.equal((await totals(DB)).reserved,1600);
 await DB.batch(steps);assert.equal(await generalAiLunaSettlementReady(lunaProfile(DB)),true);
 const next=crypto.randomUUID();await reserveLuna(DB,'chat',next);
 await assert.rejects(()=>reserveLuna(DB,'chat',next));
 assert.equal((await totals(DB)).reserved,101600);
});

test('Luna research without one completed search and valid citations never falls back or refunds',async t=>{
 const DB=await fixture(t,{luna:true}),env=lunaProfile(DB),original=globalThis.fetch;let calls=0;
 t.after(()=>{globalThis.fetch=original});
 const message={type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'Unverified'}]};
 const search={type:'web_search_call',status:'completed'};
 for(const outputs of [[message],[search,search,message],[search,message]]){
  globalThis.fetch=async url=>{
   calls++;assert.ok(url.endsWith('/responses'));
   return Response.json({model:GENERAL_AI_LUNA_MODEL,status:'completed',usage:{input_tokens:2000,output_tokens:500},output:outputs});
  };
  const clock=t.mock.method(Date,'now',()=>Date.parse('2027-01-14T00:00:00Z'));
  try{
   const response=await handleGeneralAiRoute({request:request('Search the web for the latest Botswana news'),path:'/api/ai/general',env,auth});
   assert.equal(response.status,503);assert.equal((await response.json()).error,'research_sources_unavailable');
  }finally{clock.mock.restore()}
 }
 assert.equal(calls,3);assert.equal((await totals(DB)).reserved,300000);
});
