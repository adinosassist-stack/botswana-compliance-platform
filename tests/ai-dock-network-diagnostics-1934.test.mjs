import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import vm from "node:vm";
const source=readFileSync(new URL("../public/js/api-client.js",import.meta.url),"utf8");
test("network failure diagnostics include safe route and request correlation, never full query URL",()=>{
  const start=source.indexOf('console.error("BW API request failed"');
  assert.ok(start>=0);
  const end=source.indexOf("onError(err,",start);
  const diagnostic=source.slice(start,end);
  assert.match(diagnostic,/path:new URL\(logicalTarget\)\.pathname/);
  assert.match(diagnostic,/requestId/);
  assert.match(diagnostic,/transport:idempotent\?preferredTransport:mutationTransport\(logicalTarget\)/);
  assert.match(diagnostic,/timeoutMs:requestTimeoutMs/);
  assert.doesNotMatch(diagnostic,/url:logicalTarget/);
});

test("failed document mutations report the actual direct or root transport without query or body details",async()=>{
  const production="https://thebedesk.com";
  const staging="https://dock-staging.thebedesk.com";
  for(const [origin,expectedTransport] of [[production,"root"],[staging,"direct"]]){
    const logged=[],sent=[];
    const window={
      location:{href:origin+"/app/",origin,replace(){throw new Error("unexpected redirect")}},
      document:{querySelector(selector){
        if(selector==='meta[name="bw-runtime-mode"]')return {content:"production"};
        if(selector==='script[data-thebe-owner-whatsapp-prepare]')return {};
        return null;
      }},
      crypto:{randomUUID:()=>"synthetic-diagnostic-id"}
    };
    const fetch=async(url)=>{sent.push(String(url));throw new TypeError("synthetic network failure")};
    vm.runInNewContext(source,{window,fetch,URL,Headers,AbortController,FormData,setTimeout,clearTimeout,console:{error(...args){logged.push(args)}}});
    const client=window.BW.api.createClient({retries:0});
    await assert.rejects(client.request("/api/ai/general?test_only=SYNTHETIC_QUERY_MARKER",{method:"POST",body:'{"question":"SYNTHETIC_BODY_MARKER"}'}),{code:"network_error"});
    assert.equal(sent.length,1);
    assert.equal(new URL(sent[0]).pathname,expectedTransport==="direct"?"/api/ai/general":"/");
    const diagnostic=logged.find(args=>args[0]==="BW API request failed");
    assert.ok(diagnostic,"network failure must produce a correlated safe diagnostic");
    assert.deepEqual(JSON.parse(diagnostic[1]),{
      path:"/api/ai/general",method:"POST",status:0,code:"network_error",
      requestId:"synthetic-diagnostic-id",transport:expectedTransport,attempt:1,timeoutMs:18000
    });
    assert.doesNotMatch(diagnostic[1],/SYNTHETIC_QUERY_MARKER|SYNTHETIC_BODY_MARKER|https?:\/\//);
  }
});
