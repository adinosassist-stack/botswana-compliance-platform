import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source=readFileSync(new URL("../public/js/api-client.js",import.meta.url),"utf8");
const production="https://thebedesk.com";
const staging="https://dock-staging.thebedesk.com";

function bootstrap(origin,{status=200}={}){
  const href=origin+"/app/?document=test#dock";
  const redirects=[],requests=[];
  const window={
    location:{href,origin,replace(target){redirects.push(target)}},
    document:{querySelector(selector){
      if(selector==='meta[name="bw-runtime-mode"]')return {content:"production"};
      if(selector==='script[data-thebe-owner-whatsapp-prepare]')return {};
      return null;
    }},
    crypto:{randomUUID:()=>"synthetic-test-request"}
  };
  const fetch=async (target,options)=>{
    requests.push({target:String(target),options});
    const body=status===401?JSON.stringify({error:"unauthenticated"}):JSON.stringify({ok:true});
    return new Response(body,{status,headers:{"content-type":"application/json"}});
  };
  vm.runInNewContext(source,{window,fetch,URL,Headers,AbortController,FormData,setTimeout,clearTimeout,console:{error(){}}});
  return {redirects,requests,client:window.BW.api.createClient({retries:0,getCsrfToken:()=>"synthetic-csrf"})};
}

test("exact protected HTTPS staging stays in the real authenticated application",async()=>{
  const {redirects,requests,client}=bootstrap(staging);
  assert.deepEqual(redirects,[],"staging must never canonicalize to the production domain");
  assert.equal((await client.request("/api/auth/me")).ok,true);
  assert.equal(requests.length,1);
  assert.equal(requests[0].target,staging+"/api/auth/me");
  assert.equal(requests[0].options.credentials,"same-origin");
  assert.equal(requests[0].options.redirect,"error");
  await client.request("/api/ai/general",{method:"POST",body:'{"message":"synthetic"}'});
  assert.equal(new URL(requests[1].target).origin,staging);
  assert.equal(requests[1].options.headers.get("x-csrf-token"),"synthetic-csrf");
  const pdf=await client.requestRaw("/api/ai/exports/staging-pdf");
  assert.equal(pdf.status,200);
  assert.equal(new URL(requests[2].target).origin,staging);
  assert.equal(requests[2].options.credentials,"same-origin");
  assert.equal(requests[2].options.redirect,"error");
});

test("cross-origin requests remain blocked in production and staging",async()=>{
  for(const [origin,other] of [[production,staging],[staging,production]]){
    const {client,requests}=bootstrap(origin);
    await assert.rejects(client.request(other+"/api/auth/me"),{code:"cross_origin_api_blocked"});
    await assert.rejects(client.requestRaw(other+"/api/ai/exports/staging-pdf"),{code:"cross_origin_api_blocked"});
    assert.equal(requests.length,0);
  }
});

test("unauthenticated staging responses stay rejected by the real client",async()=>{
  const {client,requests}=bootstrap(staging,{status:401});
  await assert.rejects(client.request("/api/auth/me"),{status:401,code:"unauthenticated"});
  assert.ok(requests.length>0);
  assert.ok(requests.every(r=>new URL(r.target).origin===staging));
});

test("production behavior is preserved, and noncanonical origins still fail closed",async()=>{
  const prod=bootstrap(production);
  assert.deepEqual(prod.redirects,[]);
  assert.equal((await prod.client.request("/api/auth/me")).ok,true);
  for(const origin of ["http://dock-staging.thebedesk.com","https://dock-staging.thebedesk.com:8443","https://dock-staging.thebedesk.com.example.invalid","https://other-staging.thebedesk.com"]){
    const {redirects,requests,client}=bootstrap(origin);
    assert.deepEqual(redirects,[production+"/app/?document=test#dock"]);
    await assert.rejects(client.request("/api/auth/me"),{code:"canonical_origin_required"});
    assert.equal(requests.length,0);
  }
});

test("local development remains unchanged",async()=>{
  const {redirects,client,requests}=bootstrap("http://localhost:3000");
  assert.deepEqual(redirects,[]);
  assert.equal((await client.request("/api/auth/me")).ok,true);
  assert.equal(new URL(requests[0].target).origin,"http://localhost:3000");
});

test("isolated Dock document creation and PDF POSTs use the staging Worker's exact direct routes",async()=>{
  const creation=bootstrap(staging);
  await creation.client.request("/api/ai/general",{method:"POST",body:JSON.stringify({question:"Create a synthetic letter",documentMode:true})});
  assert.equal(creation.requests.length,1);
  assert.equal(creation.requests[0].target,staging+"/api/ai/general");
  assert.equal(creation.requests[0].options.headers.get("x-csrf-token"),"synthetic-csrf");
  const pdf=bootstrap(staging);
  await pdf.client.requestRaw("/api/ai/exports/staging-pdf",{method:"POST",body:'{"conversationId":"synthetic","messageId":"synthetic"}'});
  assert.equal(pdf.requests.length,1);
  assert.equal(pdf.requests[0].target,staging+"/api/ai/exports/staging-pdf");
  assert.equal(pdf.requests[0].options.headers.get("x-csrf-token"),"synthetic-csrf");
});

test("normal API transport remains unchanged for production and unrelated staging endpoints",async()=>{
  const prod=bootstrap(production);
  await prod.client.request("/api/ai/general",{method:"POST",body:'{"question":"Synthetic transport test"}'});
  assert.equal(new URL(prod.requests[0].target).pathname,"/");
  assert.equal(new URL(prod.requests[0].target).searchParams.get("__thebe_api_path"),"/api/ai/general");
  const stage=bootstrap(staging);
  await stage.client.request("/api/example",{method:"POST",body:'{}'});
  assert.equal(new URL(stage.requests[0].target).pathname,"/");
  assert.equal(new URL(stage.requests[0].target).searchParams.get("__thebe_api_path"),"/api/example");
});

test("failed staged document mutation is never replayed or tunneled",async()=>{
  const {client,requests}=bootstrap(staging,{status:503});
  await assert.rejects(client.request("/api/ai/general",{method:"POST",body:'{"question":"Create synthetic letter","documentMode":true}'}),{status:503});
  assert.equal(requests.length,1);
  assert.equal(requests[0].target,staging+"/api/ai/general");
});
