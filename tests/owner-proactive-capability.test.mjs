import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {mountOwnerProactiveAttention} from '../public/js/owner-proactive-attention.mjs';

const server=readFileSync(new URL('../cloudflare/src/production-entry.js',import.meta.url),'utf8');
const marker='thebe-owner-attention-enabled';
const canonical='https://thebedesk.com';
function fakeHost(content=null){
 return {hidden:false,textContent:'',children:['stale'],ownerDocument:{querySelector(selector){
  assert.equal(selector,'meta[name="'+marker+'"]');
  return content===null?null:{content};
 }},replaceChildren(){this.children=[];}};
}
test('default-off startup skips the optional suggestions endpoint instead of producing a route error',async()=>{
 const host=fakeHost();let calls=0;
 const result=await mountOwnerProactiveAttention(host,{request:async()=>{calls++;throw Object.assign(Error('route unavailable'),{code:'api_transport_unavailable'});}});
 assert.equal(calls,0);assert.equal(result,false);assert.equal(host.hidden,true);assert.deepEqual(host.children,[]);
});
test('false, case variants and invalid capabilities are fail-closed',async()=>{
 for(const value of ['false','TRUE','1','', ' true ']){
  const host=fakeHost(value);let calls=0;
  await mountOwnerProactiveAttention(host,{request:async()=>{calls++;throw Error('unexpected request');}});
  assert.equal(calls,0);assert.equal(host.hidden,true);
 }
});
test('explicit capability permits the existing endpoint and real failures remain visible',async()=>{
 const host=fakeHost('true');let calls=[];
 await mountOwnerProactiveAttention(host,{request:async path=>{calls.push(path);throw Object.assign(Error('real service failure'),{status:503,code:'network_error'});}});
 assert.deepEqual(calls,['/api/ai/operator/attention']);
 assert.match(host.textContent,/suggestions are unavailable/i);
});
function bridge(){
 const start=server.indexOf('function injectOwnerAttentionCapabilityMeta(');
 assert.ok(start>=0,'server capability bridge must exist');
 const end=server.indexOf('\nfunction injectGeneralAiCapabilityMeta(',start);
 assert.ok(end>start,'bridge boundary');
 return vm.runInNewContext(server.slice(start,end)+'\n;injectOwnerAttentionCapabilityMeta',{URL});
}
const env={THEBE_PROACTIVE_ALERTS_ENABLED:'true',PUBLIC_ORIGIN:canonical,DB:{prepare(){throw Error('capability must never query DB')}}};
const html='<!doctype html><html><head><meta name="other" content="yes"></head><body></body></html>';
function count(s){return (s.match(/name="thebe-owner-attention-enabled" content="true"/g)||[]).length;}
test('server requires exact enabled flag, configured HTTPS origin, workspace path and DB capability',()=>{
 const f=bridge();
 for(const path of ['/','/app','/app/'])assert.equal(count(f(html,env,true,canonical+path)),1);
 for(const altered of [{...env,THEBE_PROACTIVE_ALERTS_ENABLED:'false'},{...env,THEBE_PROACTIVE_ALERTS_ENABLED:undefined},{...env,THEBE_PROACTIVE_ALERTS_ENABLED:true},{...env,DB:{}},{...env,PUBLIC_ORIGIN:''}])assert.equal(count(f(html,altered,true,canonical+'/app/')),0);
 assert.equal(count(f(html,env,false,canonical+'/app/')),0);
 assert.equal(count(f(html,env,true,'https://elsewhere.invalid/app/')),0);
 assert.equal(count(f(html,env,true,canonical+'/pricing/')),0);
 assert.equal(count(f(html,{...env,PUBLIC_ORIGIN:'http://thebedesk.com'},true,'http://thebedesk.com/app/')),0);
 assert.equal(count(f(html,env,true,canonical+'/?__thebe_api_path=/api/state')),0);
});
test('server strips quoted/unquoted stale marker and emits at most one trusted marker',()=>{
 const f=bridge(),stale=html.replace('</head>', '<meta NAME="thebe-owner-attention-enabled" content="true"><meta content=true name=thebe-owner-attention-enabled><meta name=other-flag content=true></head>');
 const off=f(stale,{...env,THEBE_PROACTIVE_ALERTS_ENABLED:'false'},true,canonical+'/app/');
 assert.doesNotMatch(off,/thebe-owner-attention-enabled/i);assert.match(off,/other-flag/);
 const on=f(stale,env,true,canonical+'/app/');
 assert.equal(count(on),1);assert.equal((on.match(/thebe-owner-attention-enabled/gi)||[]).length,1);
 assert.equal(count(f(on,env,true,canonical+'/app/')),1);
});
test('actual workspace HTML response uses capability bridge',()=>{
 assert.match(server,/repaired\s*=\s*injectOwnerAttentionCapabilityMeta\(repaired,env,workspaceSurface,request\.url\)/);
});

test('actual shared API client makes zero transport probes when disabled and still reports a real unavailable route when enabled',async()=>{
 const source=readFileSync(new URL('../public/js/api-client.js',import.meta.url),'utf8');
 let requests=[],errors=[];
 const window={location:{href:canonical+'/app/',origin:canonical}};
 const sandbox={window,URL,Headers,Response,AbortController,FormData,crypto:globalThis.crypto,
  fetch:async url=>{requests.push(new URL(url).pathname);return Response.json({error:'not_found'},{status:404});},
  setTimeout,clearTimeout,console:{error(){}}};
 vm.runInNewContext(source,sandbox);
 const client=window.BW.api.createClient({onError:error=>errors.push(error.code),retries:0});
 const off=fakeHost();
 await mountOwnerProactiveAttention(off,{request:client.request});
 assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);assert.equal(off.hidden,true);
 const on=fakeHost('true');
 await mountOwnerProactiveAttention(on,{request:client.request});
 assert.deepEqual(requests,['/','/__thebe_api/ai/operator/attention','/api/ai/operator/attention']);
 assert.deepEqual(errors,['api_transport_unavailable']);assert.match(on.textContent,/suggestions are unavailable/i);
});
