import test from 'node:test';
import assert from 'node:assert/strict';
import {advisorProviderInput,advisorProviderOutput,advisorProviderErrorIsRetryable,runAdvisorProviderWithRetry} from '../cloudflare/src/advisor-provider-contract.js';
test('GLM uses bounded chat completion and JSON object mode and explicit schema guidance without reasoning',()=>{
 const schema={type:'object'},r=advisorProviderInput('@cf/zai-org/glm-4.7-flash','workspace prompt',schema);
 assert.equal(r.messages.length,1);
 assert.equal(r.messages[0].role,'user');
 assert.ok(r.messages[0].content.startsWith('workspace prompt\n'));
 assert.ok(r.messages[0].content.endsWith(JSON.stringify(schema)));
 assert.match(r.messages[0].content,/answer must be a string/);
 assert.equal(r.chat_template_kwargs.enable_thinking,false);
 assert.equal(r.max_completion_tokens,1000);
 assert.deepEqual(r.response_format,{type:'json_object'});
 assert.equal('prompt' in r,false);
});
test('chat answer is taken only from completed visible content; reasoning is never an answer',()=>{
 const content='{"answer":"Recorded answer"}';
 assert.equal(advisorProviderOutput({choices:[{finish_reason:'stop',message:{content,reasoning:'private reasoning'}}]}),content);
 for(const result of [
  {choices:[{finish_reason:'length',message:{content}}]},
  {choices:[{finish_reason:'stop',message:{reasoning:content}}]},
  {choices:[{finish_reason:'stop',message:{content,refusal:'refused'}}]},
  {choices:[{finish_reason:'stop',message:{content,tool_calls:[{}]}}]},
  {choices:[]}
 ])assert.throws(()=>advisorProviderOutput(result),/ai_advisor_/);
});
test('legacy model input and response variants remain supported',()=>{
 assert.equal(advisorProviderInput('legacy-model','prompt',{}).max_tokens,1000);
 assert.equal(advisorProviderOutput({response:'legacy JSON'}),'legacy JSON');
 const raw={answer:'legacy object'};assert.equal(advisorProviderOutput(raw),raw);
});

test('transient provider failures receive exactly one bounded retry',async()=>{
 let calls=0,delays=[];
 const value=await runAdvisorProviderWithRetry(async()=>{
  calls++;
  if(calls===1)throw Object.assign(new Error('upstream overloaded'),{status:503});
  return {response:'ok'};
 },{sleep:async ms=>delays.push(ms)});
 assert.deepEqual(value,{response:'ok'});
 assert.equal(calls,2);
 assert.deepEqual(delays,[150]);
});
test('permanent provider failures are not retried',async()=>{
 let calls=0;
 await assert.rejects(()=>runAdvisorProviderWithRetry(async()=>{
  calls++;
  throw Object.assign(new Error('invalid model request'),{status:400});
 }));
 assert.equal(calls,1);
});
test('second transient failure is surfaced without an unbounded loop',async()=>{
 let calls=0;
 await assert.rejects(()=>runAdvisorProviderWithRetry(async()=>{
  calls++;
  throw Object.assign(new Error('temporarily unavailable'),{status:503});
 }));
 assert.equal(calls,2);
});
test('transient error classification is conservative',()=>{
 assert.equal(advisorProviderErrorIsRetryable(Object.assign(new Error('rate limit'),{status:429})),true);
 assert.equal(advisorProviderErrorIsRetryable(Object.assign(new Error('unauthorized'),{status:401})),false);
 assert.equal(advisorProviderErrorIsRetryable(new Error('ai_advisor_invalid_output')),false);
 assert.equal(advisorProviderErrorIsRetryable(new Error('ai_advisor_incomplete_output')),true);
 assert.equal(advisorProviderErrorIsRetryable(new Error('ai_advisor_invalid_json')),true);
});
