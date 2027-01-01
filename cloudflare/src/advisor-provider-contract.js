// Keep the provider envelope separate from the governed answer and citation validator.
export function advisorProviderInput(model,prompt,schema){
 if(model==='@cf/zai-org/glm-4.7-flash')return {
  messages:[{role:'user',content:prompt+'\nReturn only compact JSON matching this schema. The answer must be a string. Use empty arrays where applicable.\n'+JSON.stringify(schema)}],
  chat_template_kwargs:{enable_thinking:false},
  // Strict schema decoding can exhaust GLM's token budget on whitespace.
  response_format:{type:'json_object'},
  max_completion_tokens:1000,temperature:0.1
 };
 return {prompt,response_format:{type:'json_schema',json_schema:schema},max_tokens:1000,temperature:0.1};
}
export function advisorProviderOutput(result){
 if(result&&typeof result==='object'&&Array.isArray(result.choices)){
  const choice=result.choices[0];
  if(choice?.finish_reason!=='stop')throw Error('ai_advisor_incomplete_output');
  const message=choice.message;
  if(message?.refusal||message?.tool_calls?.length||message?.function_call)throw Error('ai_advisor_invalid_output');
  if(typeof message?.content!=='string'||!message.content.trim())throw Error('ai_advisor_answer_missing');
  return message.content;
 }
 return result&&typeof result==='object'&&'response' in result?result.response:result;
}

const RETRYABLE_PROVIDER_CODES=new Set(['aborterror','econnreset','econnrefused','etimedout','eai_again','networkerror','fetcherror','ai_advisor_incomplete_output','ai_advisor_answer_missing','ai_advisor_invalid_json']);
export function advisorProviderErrorIsRetryable(error){
 const status=Number(error?.status??error?.statusCode??error?.response?.status??error?.cause?.status);
 if(status===429||(status>=500&&status<=599))return true;
 const code=String(error?.code??'').toLowerCase();
 const message=String(error?.message??error??'').toLowerCase();
 if(RETRYABLE_PROVIDER_CODES.has(code)||RETRYABLE_PROVIDER_CODES.has(message))return true;
 return /temporar(?:y|ily) unavailable|service unavailable|overloaded|rate.?limit|timed? ?out|network error|fetch failed|connection reset|upstream error/.test(message);
}
export async function runAdvisorProviderWithRetry(run,{sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 if(typeof run!=='function')throw new TypeError('advisor_provider_runner_required');
 try{return await run()}catch(error){
  if(!advisorProviderErrorIsRetryable(error))throw error;
  await sleep(150);
  return run();
 }
}
