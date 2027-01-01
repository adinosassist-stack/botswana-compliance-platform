// This budget belongs to the whole installation, never to a user or tenant.
// Uncertain provider charges retain their full reservation. Confirmed successful
// usage may settle once, through a separately approved atomic SQL migration.
export const GENERAL_AI_MONTHLY_MICRO_USD=10_000_000;
export const GENERAL_AI_REQUEST_MICRO_USD=100_000;
export const GENERAL_AI_BUDGET_MODEL="gpt-4.1-mini-2025-04-14";
// Pricing rechecked 2026-12-29; stop before the scheduled 2027-01-14 model retirement.
export const GENERAL_AI_PRICE_REVIEW_EXPIRES="2027-01-13T00:00:00Z";
// Reviewed 2026-12-30. Successor opt-in remains off until protected qualification.
export const GENERAL_AI_LUNA_MODEL="gpt-6-luna";
export const GENERAL_AI_LUNA_PRICE_REVIEW_EXPIRES="2027-02-01T00:00:00Z";
const LUNA_MAX_INPUT_TOKENS=128_000;
// One search $0.01 plus the whole documented 128k search context at input rates,
// even if that context is already reflected in provider input usage.
const LUNA_SEARCH_SURCHARGE_MICRO_USD=22_800;
export function requiresGeneralAiSharedBudget(env,origin){
  return env?.APP_ENV==="production"||origin==="https://thebedesk.com"||env?.THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED==="true"||env?.THEBE_GENERAL_AI_MODEL===GENERAL_AI_LUNA_MODEL;
}
export function generalAiBudgetProfileReady(env,now=Date.now()){
  const model=env?.THEBE_GENERAL_AI_MODEL;
  const expires=model===GENERAL_AI_BUDGET_MODEL?GENERAL_AI_PRICE_REVIEW_EXPIRES:
    model===GENERAL_AI_LUNA_MODEL&&env.THEBE_GENERAL_AI_LUNA_PROFILE_ENABLED==="true"
      ?GENERAL_AI_LUNA_PRICE_REVIEW_EXPIRES:null;
  return !!expires&&env?.THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED==="true"&&
    (env.THEBE_GENERAL_AI_MODEL_PROVIDER??"openai")==="openai"&&
    env.THEBE_GENERAL_AI_RESEARCH_PROVIDER==="openai"&&
    env.THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD===String(GENERAL_AI_MONTHLY_MICRO_USD)&&
    typeof env.DB?.prepare==="function"&&Number.isFinite(now)&&now<Date.parse(expires);
}
// Refuse successor calls before any provider access if the separately reviewed
// additive settlement schema is absent. Legacy configuration remains compatible.
export async function generalAiLunaSettlementReady(env){
  if(env?.THEBE_GENERAL_AI_MODEL!==GENERAL_AI_LUNA_MODEL)return true;
  try{
    const row=await env.DB.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE
      (type='table' AND name IN ('general_ai_global_luna_settlement','general_ai_global_luna_reservation')) OR
      (type='trigger' AND name='general_ai_global_no_reset' AND sql LIKE '%general_ai_global_luna_settlement%') OR
      (type='trigger' AND name IN ('general_ai_global_luna_validate','general_ai_global_luna_settle',
        'general_ai_global_luna_no_update','general_ai_global_luna_no_delete',
        'general_ai_global_legacy_excludes_luna','general_ai_global_luna_reservation_validate',
        'general_ai_global_luna_reservation_no_update','general_ai_global_luna_reservation_no_delete'))`).first();
    return row?.n===11&&typeof env.DB.batch==="function";
  }catch{return false}
}
export async function reserveGeneralAiSharedBudget(db,{requestId,kind,model=GENERAL_AI_BUDGET_MODEL}={}){
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(requestId||"")||!["chat","research"].includes(kind)||![GENERAL_AI_BUDGET_MODEL,GENERAL_AI_LUNA_MODEL].includes(model))
    throw Error("invalid_general_ai_reservation");
  // SQLite chooses UTC month inside the same statement that increments the cap.
  const reservation=db.prepare(`INSERT INTO general_ai_global_reservation
    (request_id,period,amount_micro_usd,kind) VALUES (?,strftime('%Y-%m','now'),?,?)`)
    .bind(requestId,GENERAL_AI_REQUEST_MICRO_USD,kind);
  if(model===GENERAL_AI_LUNA_MODEL){
    // Tag the exact model in the same atomic D1 batch as the original cap charge.
    const tag=db.prepare("INSERT INTO general_ai_global_luna_reservation(request_id) VALUES (?)").bind(requestId);
    const results=await db.batch([reservation,tag]);
    if(!Array.isArray(results)||results.length!==2||results.some(result=>result?.success!==true))
      throw Error("general_ai_budget_denied");
    return;
  }
  const result=await reservation.run();
  if(result?.success!==true)throw Error("general_ai_budget_denied");
}

/**
 * Confirmed token usage, priced conservatively in integer microdollars.
 * No cache discount. Search includes its tool fee and an additional model-specific
 * conservative search-content allowance even if input usage already includes it.
 * This is an upper estimate from usage, not a reconciled provider invoice.
 */
export function generalAiConfirmedCharge(usage,kind){
  if(usage?.provider!=="openai"||![GENERAL_AI_BUDGET_MODEL,GENERAL_AI_LUNA_MODEL].includes(usage.model)||usage.usageKnown!==true||
     !Number.isSafeInteger(usage.inputTokens)||usage.inputTokens<1||usage.inputTokens>1047576||
     !Number.isSafeInteger(usage.outputTokens)||usage.outputTokens<1||usage.outputTokens>1200||
     !["chat","research"].includes(kind)||
     (kind==="research"&&usage.searchCalls!==1)||
     (kind==="chat"&&usage.searchCalls!==undefined&&usage.searchCalls!==0))return null;
  const luna=usage.model===GENERAL_AI_LUNA_MODEL;
  if(luna&&usage.inputTokens>LUNA_MAX_INPUT_TOKENS)return null;
  const charge=luna
    ?Math.ceil((usage.inputTokens+usage.outputTokens*5)/10)+(kind==="research"?LUNA_SEARCH_SURCHARGE_MICRO_USD:0)
    :Math.ceil((usage.inputTokens*4+usage.outputTokens*16)/10)+(kind==="research"?13200:0);
  return charge<=GENERAL_AI_REQUEST_MICRO_USD?charge:null;
}
export async function settleGeneralAiSharedBudget(db,{requestId,kind,usage}={}){
  const charge=generalAiConfirmedCharge(usage,kind);
  if(charge===null)return {settled:false};
  // Only the two exact model identifiers above can select a table.
  const table=usage.model===GENERAL_AI_LUNA_MODEL?"general_ai_global_luna_settlement":"general_ai_global_settlement";
  const result=await db.prepare(`INSERT INTO ${table}
    (request_id,model,input_tokens,output_tokens,search_calls,charged_micro_usd)
    VALUES (?,?,?,?,?,?)`).bind(requestId,usage.model,usage.inputTokens,
      usage.outputTokens,kind==="research"?1:0,charge).run();
  if(result?.success!==true)throw Error("general_ai_settlement_unconfirmed");
  return {settled:true,chargedMicroUsd:charge};
}
