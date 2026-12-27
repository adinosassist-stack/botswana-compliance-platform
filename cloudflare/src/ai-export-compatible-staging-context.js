// This opt-in is reserved for the protected hosted rehearsal. No existing
// deployment profile enables it.
import { hostedDocumentWindowOpen } from "./general-ai-dock-staging-relay.js";
import { generalAiModelReady } from "./general-ai-model-provider.js";

export const COMPATIBLE_STAGING_ORIGIN = "https://ai-staging.thebedesk.com";
export const COMPATIBLE_STAGING_PDF_PATH = "/api/ai/exports/staging-pdf";
export const COMPATIBLE_STAGING_DATABASE = "f962cc50-9cdb-4a20-a6ad-1b378c39f6ad";
export const COMPATIBLE_STAGING_BUCKET = "bw-ai-exports-production-compatible-staging";

export function compatibleStagingPdfRequested(env) {
  return env?.APP_ENV === "staging" && env.THEBE_AI_COMPATIBLE_STAGING_PDF_ENABLED === "true";
}

export function compatibleStagingPdfReady(env, now = Date.now()) {
  return compatibleStagingPdfRequested(env) &&
    hostedDocumentWindowOpen(env, now) &&
    env.PUBLIC_ORIGIN === COMPATIBLE_STAGING_ORIGIN &&
    env.AI_EXPORT_STAGING_DATABASE_ID === COMPATIBLE_STAGING_DATABASE &&
    env.AI_EXPORT_STAGING_BUCKET === COMPATIBLE_STAGING_BUCKET &&
    env.THEBE_GENERAL_AI_ENABLED === "true" &&
    env.THEBE_GENERAL_AI_DOCUMENTS_ENABLED === "true" &&
    env.THEBE_GENERAL_AI_RESEARCH_ENABLED === "false" &&
    env.THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED === "true" &&
    env.THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED === "true" &&
    env.THEBE_AI_BUDGET_ENFORCEMENT_ENABLED === "true" &&
    env.THEBE_AI_BUDGET_RESERVATION_MICRO_USD === "100000" &&
    env.THEBE_GENERAL_AI_MODEL_PROVIDER === "openai" &&
    env.THEBE_GENERAL_AI_MODEL === "gpt-4.1-mini-2025-04-14" &&
    env.THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED !== "true" &&
    env.THEBE_AI_PRODUCTION_PDF_ENABLED !== "true" &&
    env.THEBE_AI_PRODUCTION_RETENTION_ENABLED !== "true" &&
    typeof env.DB?.prepare === "function" &&
    typeof env.AI_BUDGET_DB?.prepare === "function" &&
    typeof env.AI_EXPORT_DB?.prepare === "function" &&
    env.AI_EXPORT_DB !== env.DB && env.AI_EXPORT_DB !== env.AI_BUDGET_DB &&
    !env.EVIDENCE && ["put", "get", "head", "delete", "list"].every(key=>typeof env.EXPORTS?.[key] === "function") &&
    typeof env.GENERAL_AI_RATE_LIMITER?.limit === "function" &&
    generalAiModelReady(env, COMPATIBLE_STAGING_ORIGIN);
}

export function compatibleStagingOwner(env, auth) {
  return auth?.role === "owner" &&
    typeof auth.email === "string" && auth.email.endsWith(".invalid") &&
    auth.user_id === env.DOCK_RESEARCH_FIXTURE_USER_ID &&
    auth.tenant_id === env.DOCK_RESEARCH_FIXTURE_TENANT_ID;
}
