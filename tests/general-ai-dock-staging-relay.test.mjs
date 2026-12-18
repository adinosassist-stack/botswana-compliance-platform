import assert from "node:assert/strict";
import test from "node:test";
import {relayStagingDockResearch,stagingDockCapabilities,hostedDocumentWindowOpen} from "../cloudflare/src/general-ai-dock-staging-relay.js";

const origin = "https://workspace-staging.thebedesk.com";
const token = "a".repeat(64);
const csrf = "b".repeat(64);
const question = "Search the live web for Botswana’s official 2022 census population.";
const makeRequest = (overrides = {}, suffix = "") => new Request(origin + "/api/ai/general" + suffix, {
  method: "POST",
  headers: {
    origin,
    "content-type": "application/json",
    cookie: "__Host-bw_session=" + token + "; unrelated=omit",
    "x-csrf-token": csrf,
    authorization: "Bearer omit",
    ...overrides
  },
  body: JSON.stringify({question})
});
const settings = {
  environment: "staging",
  enabled: true,
  workspaceOrigin: origin,
  authorizeSyntheticSession: async session => session.token === token && session.csrf === csrf
};

test("staging relay rejects ineligible traffic before contacting the binding", async () => {
  let calls = 0;
  const service = {fetch: async () => { calls++; return Response.json({ok: true}); }};
  const cases = [
    [makeRequest(), {environment: "production"}, 404],
    [makeRequest(), {enabled: false}, 404],
    [makeRequest({}, "?upstream=other"), {}, 404],
    [makeRequest({origin: "https://thebedesk.com"}), {}, 403],
    [makeRequest({cookie: ""}), {}, 401],
    [makeRequest({cookie: "__Host-bw_session=" + token + "; __Host-bw_session=" + token}), {}, 401],
    [makeRequest({"x-csrf-token": "c".repeat(64)}), {}, 403],
    [makeRequest(), {service: null}, 503]
  ];
  for (const [request, overrides, status] of cases) {
    const response = await relayStagingDockResearch(request, {...settings, service, ...overrides});
    assert.equal(response.status, status);
  }
  assert.equal(calls, 0);
});

test("authorized staging request uses the fixed backend and only required headers", async () => {
  const service = {async fetch(request) {
    assert.equal(request.url, "https://ai-staging.thebedesk.com/api/ai/general");
    assert.equal(request.headers.get("origin"), "https://ai-staging.thebedesk.com");
    assert.equal(request.headers.get("cookie"), "__Host-bw_session=" + token);
    assert.equal(request.headers.get("x-csrf-token"), csrf);
    assert.equal(request.headers.has("authorization"), false);
    assert.deepEqual(await request.json(), {question});
    return Response.json({ok: true}, {headers: {"set-cookie": "omit=value"}});
  }};
  const response = await relayStagingDockResearch(makeRequest(), {...settings, service});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.has("set-cookie"), false);
  assert.deepEqual(await response.json(), {ok: true});
});

test("private backend redirect fails closed", async () => {
  const service = {fetch: async () => Response.redirect("https://example.org")};
  const response = await relayStagingDockResearch(makeRequest(), {...settings, service});
  assert.equal(response.status, 502);
  assert.equal(response.headers.has("location"), false);
});

test("staged PDF relay is separately gated and forwards only a safe attachment",async()=>{
 const req=()=>new Request(origin+"/api/ai/exports/staging-pdf",{method:"POST",headers:{
  origin,"content-type":"application/json",cookie:"__Host-bw_session="+token,"x-csrf-token":csrf
 },body:JSON.stringify({conversationId:"thread",messageId:"message"})});
 let calls=0;
 const service={async fetch(request){
  calls++;assert.equal(request.url,"https://ai-staging.thebedesk.com/api/ai/exports/staging-pdf");
  assert.deepEqual(await request.json(),{conversationId:"thread",messageId:"message"});
  return new Response("%PDF-1.7",{headers:{"content-type":"application/pdf","content-disposition":'attachment; filename="proposal.pdf"',"set-cookie":"omit=value"}});
 }};
 assert.equal((await relayStagingDockResearch(req(),{...settings,service})).status,404);
 assert.equal(calls,0);
 const response=await relayStagingDockResearch(req(),{...settings,service,pdfEnabled:true});
 assert.equal(response.status,200);assert.equal(response.headers.get("content-type"),"application/pdf");
 assert.equal(response.headers.get("content-disposition"),'attachment; filename="proposal.pdf"');
 assert.equal(response.headers.get("cache-control"),"private, no-store");
 assert.equal(response.headers.has("set-cookie"),false);assert.equal(await response.text(),"%PDF-1.7");
 assert.equal(calls,1);
 const bad={fetch:async()=>new Response("bad",{headers:{"content-type":"text/html"}})};
 assert.equal((await relayStagingDockResearch(req(),{...settings,service:bad,pdfEnabled:true})).status,502);
 let checks=0;
 assert.equal((await relayStagingDockResearch(req(),{...settings,service,pdfEnabled:true,authorizeSyntheticSession:async()=>++checks===1})).status,403);
});

test("hosted OpenAI document capability fails closed unless the complete private admission profile is present",()=>{
 const full={APP_ENV:"staging",DOCK_STAGING_PROVIDER:"openai-document",DOCK_STAGING_ADMISSION_ENABLED:"true",
  DOCK_STAGING_WORKSPACE_ORIGIN:"https://dock-staging.thebedesk.com",DOCK_STAGING_ACCESS_TEAM_ORIGIN:"https://example.cloudflareaccess.com",
  DOCK_STAGING_ACCESS_AUD:"a".repeat(64),DOCK_DOCUMENT_WINDOW_DEADLINE:String(Date.now()+300000),THEBE_GENERAL_AI_RESEARCH_ENABLED:"false",THEBE_LIVE_VOICE_ENABLED:"false",
  THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED:"true",THEBE_GENERAL_AI_DOCUMENTS_ENABLED:"true",THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED:"true"};
 assert.deepEqual(stagingDockCapabilities(full),{documents:true,pdf:true,research:false});
 for(const [key,value] of Object.entries({...full,APP_ENV:"production",DOCK_STAGING_PROVIDER:"openai-document"})){
  if(key==="DOCK_STAGING_PROVIDER")continue;
  assert.equal(stagingDockCapabilities({...full,[key]:key==="APP_ENV"?value:undefined}),null,key);
 }
 assert.equal(stagingDockCapabilities({...full,DOCK_STAGING_ACCESS_TEAM_ORIGIN:"https://example.com"}),null);
 assert.equal(stagingDockCapabilities({...full,THEBE_GENERAL_AI_RESEARCH_ENABLED:"true"}),null);
 assert.deepEqual(stagingDockCapabilities({APP_ENV:"staging"}),{documents:false,pdf:false,research:true});
 assert.deepEqual(stagingDockCapabilities({DOCK_STAGING_PROVIDER:"workers-ai",THEBE_GENERAL_AI_DOCUMENTS_ENABLED:"true",THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED:"true"}),{documents:true,pdf:true,research:false});
 assert.deepEqual(stagingDockCapabilities({DOCK_STAGING_PROVIDER:"workers-ai",THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED:"true"}),{documents:false,pdf:false,research:false});
});


test("hosted document window rejects invalid, missing or expired timestamps and other profiles",()=>{
 const now=1770000000000;
 const env={APP_ENV:"staging",DOCK_STAGING_PROVIDER:"openai-document",DOCK_DOCUMENT_WINDOW_DEADLINE:String(now+600000)};
 assert.equal(hostedDocumentWindowOpen(env,now),true);
 for(const deadline of [undefined,"",String(now-1),String(now),String(now+600001),"1.77e12",now+1000])
  assert.equal(hostedDocumentWindowOpen({...env,DOCK_DOCUMENT_WINDOW_DEADLINE:deadline},now),false);
 assert.equal(hostedDocumentWindowOpen({...env,APP_ENV:"production"},now),false);
 assert.equal(hostedDocumentWindowOpen({...env,DOCK_STAGING_PROVIDER:"workers-ai"},now),false);
 assert.equal(hostedDocumentWindowOpen(env,now+600000),false);
});
