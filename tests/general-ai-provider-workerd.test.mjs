import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
const entry=`import {createGeneralAiModelProvider,createOpenAiResearchProvider} from './cloudflare/src/general-ai-model-provider.js';
export default {async fetch(request){
 try{
  const research=new URL(request.url).pathname==='/research';
  const provider=(research?createOpenAiResearchProvider:createGeneralAiModelProvider)({apiKey:'offline-test-only',model:'gpt-4.1-mini-2025-04-14'});
  const answer=await provider({question:'Explain gravity',query:'Latest public report'});
  return Response.json({ok:true,answer});
 }catch{return Response.json({ok:false},{status:503})}
}};`;
test('real workerd fetch supports chat and one search, and never forwards credentials on redirects',async t=>{
 const built=await build({stdin:{contents:entry,resolveDir:process.cwd(),sourcefile:'provider-workerd.mjs'},bundle:true,write:false,format:'esm',platform:'browser'});
 let mode='success',calls=0;
 const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:built.outputFiles[0].text,
 compatibilityDate:'2026-09-03',outboundService:async request=>{
  calls++;const url=new URL(request.url);
  assert.equal(url.origin,'https://api.openai.com');
  assert.equal(request.headers.get('authorization'),'Bearer offline-test-only');
  if(mode==='redirect')return new Response(null,{status:302,headers:{location:'https://untrusted.example/steal'}});
  const body=await request.json();assert.equal(body.store,false);
  if(url.pathname==='/v1/chat/completions'){
   assert.equal(body.max_tokens,1200);return Response.json({choices:[{message:{content:'Gravity attracts masses.'}}]});
  }
  assert.equal(url.pathname,'/v1/responses');assert.equal(body.max_tool_calls,1);
  return Response.json({status:'completed',output:[{type:'web_search_call',status:'completed'},
   {type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'Report',annotations:[{type:'url_citation',url:'https://example.com/report'}]}]}]});
 }}));
 t.after(()=>mf.dispose());
 assert.equal((await mf.dispatchFetch('https://fixture.example/chat')).status,200);
 assert.equal((await mf.dispatchFetch('https://fixture.example/research')).status,200);
 mode='redirect';
 assert.equal((await mf.dispatchFetch('https://fixture.example/chat')).status,503);
 assert.equal((await mf.dispatchFetch('https://fixture.example/research')).status,503);
 assert.equal(calls,4);
});
