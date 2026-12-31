// Retains the Release 685 backend cap and includes the reviewed-release routing
// activation candidate. Changes require
// source review and a new exact-SHA production authorization.
export const GENERAL_AI_PROFILE=Object.freeze({
 THEBE_GENERAL_AI_ENABLED:'true',
 THEBE_GENERAL_AI_RESEARCH_ENABLED:'true',
 THEBE_GENERAL_AI_UI_ENABLED:'true',
 THEBE_AI_AUTO_ROUTING_ENABLED:'true',
 THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:'true',
 THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD:'10000000',
 THEBE_GENERAL_AI_MODEL:'gpt-4.1-mini-2025-04-14',
 THEBE_GENERAL_AI_RESEARCH_PROVIDER:'openai',
});
export function verifyGeneralAiLimiter(bindings){
 const matches=bindings.filter(x=>x?.name==='GENERAL_AI_RATE_LIMITER');
 const limiter=matches[0];
 if(matches.length!==1||limiter.type!=='ratelimit'||String(limiter.namespace_id)!=='78212735'||
    limiter.simple?.limit!==6||limiter.simple?.period!==60)
  throw Error('production_general_ai_limiter_mismatch');
}
