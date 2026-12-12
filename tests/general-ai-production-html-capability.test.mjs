import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {injectGeneralAiCapabilityMeta} from "../cloudflare/src/production-entry.js";

const html='<!doctype html><html><head><title>Thebe</title></head><body>Workspace</body></html>';
const stagingEnv=(overrides={})=>({
 APP_ENV:"staging",
 PUBLIC_ORIGIN:"https://ai-staging.thebedesk.com",
 THEBE_GENERAL_AI_UI_ENABLED:"true",
 THEBE_GENERAL_AI_ENABLED:"true",
 THEBE_GENERAL_AI_RESEARCH_ENABLED:"true",
 THEBE_GENERAL_AI_DOCUMENTS_ENABLED:"true",
 THEBE_GENERAL_AI_MODEL:"gpt-4.1-mini",
 THEBE_GENERAL_AI_RESEARCH_PROVIDER:"openai",
 OPENAI_API_KEY:"synthetic-provider-key-never-render-this",
 GENERAL_AI_RATE_LIMITER:{limit:async()=>({success:true})},
 ...overrides
});

test("injects trusted chat and research capability markers only into the enabled workspace origin",()=>{
 const result=injectGeneralAiCapabilityMeta(html,stagingEnv(),true,"https://ai-staging.thebedesk.com/app");
 assert.match(result,/<meta name="thebe-general-ai-enabled" content="true">/);
 assert.match(result,/<meta name="thebe-general-ai-research-enabled" content="true">/);
 assert.match(result,/<meta name="thebe-general-ai-documents-enabled" content="true">/);
 assert.ok(result.indexOf('name="thebe-general-ai-enabled"')<result.indexOf("</head>"));
 assert.doesNotMatch(result,/synthetic-provider-key-never-render-this/);
});

test("strips stale capability markers when the UI gate is disabled or the page is public",()=>{
 const tagged='<html><head><meta name="thebe-general-ai-enabled" content="true"><meta name="thebe-general-ai-research-enabled" content="true"><meta name="thebe-general-ai-documents-enabled" content="true"></head><body></body></html>';
 for(const [env,workspace,url] of [
  [stagingEnv({THEBE_GENERAL_AI_UI_ENABLED:"false"}),true,"https://ai-staging.thebedesk.com/app"],
  [stagingEnv(),false,"https://ai-staging.thebedesk.com/"],
  [stagingEnv(),true,"https://unexpected.example/app"],
  [stagingEnv({THEBE_GENERAL_AI_ENABLED:"false"}),true,"https://ai-staging.thebedesk.com/app"]
 ]){
  const result=injectGeneralAiCapabilityMeta(tagged,env,workspace,url);
  assert.doesNotMatch(result,/thebe-general-ai-(?:research-)?enabled|thebe-general-ai-documents-enabled/);
 }
});

test("fails closed when the provider, rate limiter, or required production budget profile is incomplete",()=>{
 const url="https://ai-staging.thebedesk.com/app";
 for(const env of [
  stagingEnv({OPENAI_API_KEY:""}),
  stagingEnv({GENERAL_AI_RATE_LIMITER:undefined}),
  stagingEnv({THEBE_GENERAL_AI_MODEL:""}),
  stagingEnv({PUBLIC_ORIGIN:"not-a-valid-origin"})
 ]){
  assert.doesNotMatch(injectGeneralAiCapabilityMeta(html,env,true,url),/thebe-general-ai-enabled/);
 }
 const production=stagingEnv({
  APP_ENV:"production",
  PUBLIC_ORIGIN:"https://thebedesk.com",
  THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:"true",
  THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD:"10000000",
  THEBE_GENERAL_AI_MODEL:"gpt-4.1-mini-2025-04-14",
  DB:undefined
 });
 assert.doesNotMatch(injectGeneralAiCapabilityMeta(html,production,true,"https://thebedesk.com/app"),/thebe-general-ai-enabled/);
});

test("research marker has its own provider and feature gate",()=>{
 const noResearch=injectGeneralAiCapabilityMeta(html,stagingEnv({THEBE_GENERAL_AI_RESEARCH_ENABLED:"false"}),true,"https://ai-staging.thebedesk.com/app");
 assert.match(noResearch,/<meta name="thebe-general-ai-enabled" content="true">/);
 assert.doesNotMatch(noResearch,/thebe-general-ai-research-enabled/);
 const missingCredential=injectGeneralAiCapabilityMeta(html,stagingEnv({BRAVE_SEARCH_API_KEY:undefined,THEBE_GENERAL_AI_RESEARCH_PROVIDER:"brave"}),true,"https://ai-staging.thebedesk.com/app");
 assert.match(missingCredential,/<meta name="thebe-general-ai-enabled" content="true">/);
 assert.doesNotMatch(missingCredential,/thebe-general-ai-research-enabled/);
});

test("does not add markers when the HTML has no head closing tag",()=>{
 const result=injectGeneralAiCapabilityMeta("<html><body>Workspace</body></html>",stagingEnv(),true,"https://ai-staging.thebedesk.com/app");
 assert.doesNotMatch(result,/thebe-general-ai-enabled/);
});

test("production Wrangler profile keeps the user-facing General AI gate disabled",async()=>{
 const config=await readFile(new URL("../cloudflare/wrangler.toml",import.meta.url),"utf8");
 assert.match(config,/^THEBE_GENERAL_AI_UI_ENABLED = "false"$/m);
 assert.match(config,/^THEBE_GENERAL_AI_DOCUMENTS_ENABLED = "false"$/m);
});

test("workspace research readiness rejects invalid credentials and unsupported providers",()=>{
 const url="https://ai-staging.thebedesk.com/app";
 for(const overrides of [
  {THEBE_GENERAL_AI_RESEARCH_PROVIDER:"brave",BRAVE_SEARCH_API_KEY:"  "},
  {THEBE_GENERAL_AI_RESEARCH_PROVIDER:"brave",BRAVE_SEARCH_API_KEY:{}},
  {THEBE_GENERAL_AI_RESEARCH_PROVIDER:"unknown"}
 ]){
  const result=injectGeneralAiCapabilityMeta(html,stagingEnv(overrides),true,url);
  assert.match(result,/thebe-general-ai-enabled/);
  assert.doesNotMatch(result,/thebe-general-ai-research-enabled/);
 }
 const result=injectGeneralAiCapabilityMeta(html,stagingEnv({THEBE_GENERAL_AI_RESEARCH_PROVIDER:"brave",BRAVE_SEARCH_API_KEY:"synthetic-brave-key"}),true,url);
 assert.match(result,/thebe-general-ai-research-enabled/);
 assert.doesNotMatch(result,/synthetic-brave-key/);
});
