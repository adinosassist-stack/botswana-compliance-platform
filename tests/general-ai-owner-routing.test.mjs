import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import * as production from "../cloudflare/src/production-entry.js";
const ui=readFileSync(new URL("../public/js/owner-ask-thebe-render-v321.js",import.meta.url),"utf8");
test("owner dock preserves private advisor for tenant questions",()=>{
 assert.match(ui,/const additionalWorkspaceQuestion=question=>/);
 assert.match(ui,/const useGeneralAi=question=>generalAiEnabled\(\)&&!privateWorkspaceQuestion\(question\)&&!additionalWorkspaceQuestion\(question\)&&!actionQuestion\(question\)/);
 assert.match(ui,/const actionQuestion=question=>/);
 assert.match(ui,/transfer money/);
 assert.match(ui,/const general=useGeneralAi\(normalized\)/);
 assert.match(ui,/if\(!general\)await ensureAiCreditsReady\(\)/);
 assert.match(ui,/\?await window\.apiJson\("\/api\/ai\/general"/);
 assert.match(ui,/:await window\.apiJson\("\/api\/ai\/advisor"/);
});

test("citation links enforce HTTPS and exclude credentialed or internal hosts",()=>{
 assert.match(ui,/url\.username\|\|url\.password\|\|url\.port/);
 assert.match(ui,/url\.hostname\.includes\(":"\)/);
 assert.match(ui,/url\.protocol!=="https:"/);
 assert.match(ui,/link\.rel="noopener noreferrer"/);
});

test("search excerpts are not rendered as verified confidence",()=>{
 assert.match(ui,/result\.verification==="search_snippets_only"\?"SEARCH EXCERPTS"/);
 assert.match(ui,/result\.verification\?"general AI":"governed"/);
});

test("advisor answer card discloses unavailable and compacted workspace evidence",()=>{
 assert.match(ui,/availability\?\.financeAndBusiness==="unavailable"/);
 assert.match(ui,/availability\?\.financeAndBusinessComplete===false/);
 assert.match(ui,/Workspace data is incomplete or unavailable/);
 assert.match(ui,/result\.contextCompaction\?\.applied===true/);
 assert.match(ui,/Some lower-priority workspace records were omitted/);
});

const capabilityHtml='<html><head><meta name="thebe-general-ai-enabled" content="true"><meta name="thebe-ai-auto-routing-enabled" content="true"></head><body></body></html>';
const readyEnv=()=>({APP_ENV:'production',PUBLIC_ORIGIN:'https://thebedesk.com',
 THEBE_GENERAL_AI_UI_ENABLED:'true',THEBE_AI_AUTO_ROUTING_ENABLED:'true',
 THEBE_GENERAL_AI_ENABLED:'true',THEBE_GENERAL_AI_RESEARCH_ENABLED:'true',
 OPENAI_API_KEY:'synthetic-key',THEBE_GENERAL_AI_MODEL:'gpt-4.1-mini-2025-04-14',
 THEBE_GENERAL_AI_RESEARCH_PROVIDER:'openai',THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:'true',
 THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD:'10000000',DB:{prepare(){}},GENERAL_AI_RATE_LIMITER:{limit(){}}});
test('production workspace supplies trusted general, research and automatic routing markers',()=>{
 assert.equal(typeof production.injectGeneralAiCapabilityMeta,'function','production wrapper must bridge backend readiness to the browser');
 const html=production.injectGeneralAiCapabilityMeta(capabilityHtml,readyEnv(),true,'https://thebedesk.com/app/');
 for(const name of ['thebe-general-ai-enabled','thebe-general-ai-research-enabled','thebe-ai-auto-routing-enabled'])
  assert.equal(html.split('name="'+name+'"').length-1,1,name);
 assert.doesNotMatch(html,/thebe-general-ai-documents-enabled|thebe-ai-production-pdf-download-enabled/);
});
test('missing activation, credentials, limiter or shared-budget profile strips all capability markers',()=>{
 for(const change of [{THEBE_GENERAL_AI_UI_ENABLED:'false'},{THEBE_GENERAL_AI_ENABLED:'false'},
  {OPENAI_API_KEY:'   '},{GENERAL_AI_RATE_LIMITER:null},{DB:null},
  {THEBE_GENERAL_AI_MODEL:'unsupported'},{THEBE_GENERAL_AI_MODEL_PROVIDER:'workers-ai'},
  {THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:'false'},{THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD:'20000000'}]){
  const html=production.injectGeneralAiCapabilityMeta(capabilityHtml,{...readyEnv(),...change},true,'https://thebedesk.com/app/');
  assert.doesNotMatch(html,/thebe-general-ai-enabled|thebe-general-ai-research-enabled|thebe-ai-auto-routing-enabled/,JSON.stringify(change));
 }
});
test('public and mismatched-origin HTML cannot advertise workspace AI capabilities',()=>{
 for(const [workspace,url] of [[false,'https://thebedesk.com/'],[true,'https://other.invalid/app/']])
  assert.doesNotMatch(production.injectGeneralAiCapabilityMeta(capabilityHtml,readyEnv(),workspace,url),/thebe-general-ai-enabled|thebe-ai-auto-routing-enabled/);
});
test('research and automatic routing retain independent switches',()=>{
 const html=production.injectGeneralAiCapabilityMeta(capabilityHtml,{...readyEnv(),THEBE_GENERAL_AI_RESEARCH_ENABLED:'false',THEBE_AI_AUTO_ROUTING_ENABLED:'false'},true,'https://thebedesk.com/app/');
 assert.match(html,/name="thebe-general-ai-enabled"/);
 assert.doesNotMatch(html,/thebe-general-ai-research-enabled|thebe-ai-auto-routing-enabled/);
});
test('production marker bridge selects general and research while retaining private routing',()=>{
 const dock=readFileSync(new URL('../public/js/thebe-live-voice.js',import.meta.url),'utf8');
 const start=dock.indexOf('  function chooseAutomaticAiRoute('),end=dock.indexOf('  function automaticAiAvailable(',start);
 const choose=new Function(dock.slice(start,end)+';return chooseAutomaticAiRoute;')();
 const html=production.injectGeneralAiCapabilityMeta('<html><head></head></html>',readyEnv(),true,'https://thebedesk.com/app/');
 const flags={enabled:html.includes('name="thebe-general-ai-enabled"')&&html.includes('name="thebe-ai-auto-routing-enabled"'),researchEnabled:html.includes('name="thebe-general-ai-research-enabled"')};
 assert.equal(choose('Hello',flags),'general');
 assert.equal(choose('What is the latest business news?',flags),'web_research');
 for(const q of ['Show my invoices','Approve payment','Search the web for our customer accounts'])assert.equal(choose(q,flags),'ask');
 assert.equal(choose('Hello',{...flags,hasContext:true}),'ask');
});
