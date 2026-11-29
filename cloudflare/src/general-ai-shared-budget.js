// This budget belongs to the whole installation, never to a user or tenant.
// Conservative reservations are permanent, including provider failures/timeouts.
export const GENERAL_AI_MONTHLY_MICRO_USD=10_000_000;
export const GENERAL_AI_REQUEST_MICRO_USD=100_000;
export const GENERAL_AI_BUDGET_MODEL="gpt-4.1-mini-2025-04-14";
export const GENERAL_AI_PRICE_REVIEW_EXPIRES="2027-01-01T00:00:00Z";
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
