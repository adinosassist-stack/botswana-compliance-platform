// This budget belongs to the whole installation, never to a user or tenant.
// Uncertain provider charges retain their full reservation. Confirmed successful
// usage may settle once, through a separately approved atomic SQL migration.
export const GENERAL_AI_MONTHLY_MICRO_USD=10_000_000;
export const GENERAL_AI_REQUEST_MICRO_USD=100_000;
export const GENERAL_AI_BUDGET_MODEL="gpt-4.1-mini-2025-04-14";
// Pricing rechecked 2026-12-29; stop before the scheduled 2027-01-14 model retirement.
export const GENERAL_AI_PRICE_REVIEW_EXPIRES="2027-01-13T00:00:00Z";
export function requiresGeneralAiSharedBudget(env,origin){
  return env?.APP_ENV==="production"||origin==="https://thebedesk.com"||env?.THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED==="true";
}
export function generalAiBudgetProfileReady(env,now=Date.now()){
  return env?.THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED==="true"&&
    env.THEBE_GENERAL_AI_MODEL===GENERAL_AI_BUDGET_MODEL&&
    env.THEBE_GENERAL_AI_RESEARCH_PROVIDER==="openai"&&
    env.THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD===String(GENERAL_AI_MONTHLY_MICRO_USD)&&
    typeof env.DB?.prepare==="function"&&Number.isFinite(now)&&now<Date.parse(GENERAL_AI_PRICE_REVIEW_EXPIRES);
}
export async function reserveGeneralAiSharedBudget(db,{requestId,kind}={}){
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(requestId||"")||!["chat","research"].includes(kind))
    throw Error("invalid_general_ai_reservation");
  // SQLite chooses UTC month inside the same statement that increments the cap.
  const result=await db.prepare(`INSERT INTO general_ai_global_reservation
    (request_id,period,amount_micro_usd,kind) VALUES (?,strftime('%Y-%m','now'),?,?)`)
    .bind(requestId,GENERAL_AI_REQUEST_MICRO_USD,kind).run();
  if(result?.success!==true)throw Error("general_ai_budget_denied");
}

/**
 * Confirmed token usage, priced conservatively in integer microdollars.
 * No cache discount. Search includes its tool fee AND an additional 8k input
 * block even if the provider's input count already includes search content.
 * This is an upper estimate from usage, not a reconciled provider invoice.
 */
export function generalAiConfirmedCharge(usage,kind){
  if(usage?.provider!=="openai"||usage.model!==GENERAL_AI_BUDGET_MODEL||usage.usageKnown!==true||
     !Number.isSafeInteger(usage.inputTokens)||usage.inputTokens<1||usage.inputTokens>1047576||
     !Number.isSafeInteger(usage.outputTokens)||usage.outputTokens<1||usage.outputTokens>1200||
     !["chat","research"].includes(kind)||
     (kind==="research"&&usage.searchCalls!==1)||
     (kind==="chat"&&usage.searchCalls!==undefined&&usage.searchCalls!==0))return null;
  const charge=Math.ceil((usage.inputTokens*4+usage.outputTokens*16)/10)+(kind==="research"?13200:0);
  return charge<=GENERAL_AI_REQUEST_MICRO_USD?charge:null;
}
export async function settleGeneralAiSharedBudget(db,{requestId,kind,usage}={}){
  const charge=generalAiConfirmedCharge(usage,kind);
  if(charge===null)return {settled:false};
  const result=await db.prepare(`INSERT INTO general_ai_global_settlement
    (request_id,model,input_tokens,output_tokens,search_calls,charged_micro_usd)
    VALUES (?,?,?,?,?,?)`).bind(requestId,GENERAL_AI_BUDGET_MODEL,usage.inputTokens,
      usage.outputTokens,kind==="research"?1:0,charge).run();
  if(result?.success!==true)throw Error("general_ai_settlement_unconfirmed");
  return {settled:true,chargedMicroUsd:charge};
}
