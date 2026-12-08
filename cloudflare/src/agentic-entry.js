import {guardPausedWorkspaceWrites} from "./platform-subscription-controls.js";
import {authenticateWorkspaceSession} from "./worker.js";
import withReportAttachments from "./report-attachments-entry.js";
import {ledgerSchemaReady} from "./ledger-schema-readiness.js";
import base from "./production-entry.js";
import {handleAgenticAuthorityRequest} from "./agentic-authority-core.js";
import {handleAgenticControlPlaneRequest} from "./agentic-control-plane.js";
import {handleAgenticResponsibilityRequest} from "./agentic-responsibility-api.js";
import {handleWorkspaceAgentTasksRequest} from "./workspace-agent-tasks-api.js";
import {isWorkspaceAgentAdvisoryPath,workspaceAgentAdvisoryApiAllowed,denyUnqualifiedWorkspaceAgentApi} from "./workspace-agent-api-staging-gate.js";
import {handleAgenticResponsibilityCommand} from "./agentic-responsibility-command.js";
import {handleAgenticWhatsAppRequest} from "./agentic-whatsapp-core.js";
import {handleEmployeeDispatchRequest,runEmployeeDispatchSweep} from "./employee-dispatch.js";
import {handleAgenticTaskExecutionRequest} from "./agentic-task-execution.js";
import {handleInternalAutonomyRequest,runDueInternalAutonomy} from "./agent-internal-autonomy.js";
import {handleJitCapabilityGovernanceRequest} from "./jit-capability-governance-entry.js";
import {handleAgenticPersistentTaskRequest} from "./agentic-persistent-tasks.js";
import {handleAgenticLiveVoiceRequest} from "./agentic-live-voice.js";
import {handleAgenticLivePreviewRequest} from "./agentic-live-preview.js";
import {handleAgenticFinanceReconciliationRequest} from "./agentic-finance-reconciliation.js";
import {preparePlatformOwnerLogin,withPlatformOwnerAdminEnv} from "./platform-owner-access.js";
import {applyClientRuntimeIdentity} from "./client-runtime-identity.js";
import {DAILY_BRIEF_PATH,ownerAttentionDailyBrief} from "./owner-attention-entry.js";
import {withRegulatoryRuleInsertFix} from "./regulatory-rule-insert-sql-fix.js";
import {observePopSchema} from "./pop-schema-readiness.js";

const V81_SCHEMA_DELTA="072_paye_payment_month_confirmations.sql";
const COLD_START_REDUNDANT_RENDER="if(!options?.skipDataRefresh)queueMicrotask(()=>renderAll())";
const COLD_START_GUARDED_RENDER="if(!options?.skipDataRefresh&&!options?.roleRedirect)queueMicrotask(()=>renderAll())";
const SYNTHETIC_BOOT_TRACE_PREFIX="THEBE_SYNTHETIC_BOOT";
const SYNTHETIC_BOOT_TRACE_PARAMS=new Set(["desktop-owner-proof","authenticated-mobile-proof"]);
const SYNTHETIC_AUTH_ME_BOOT_SOURCE='const info=await productionApiClient.request("/api/auth/me");currentUser=';
const SYNTHETIC_STATE_BOOT_SOURCE='const st=consumeInitialWorkspaceState()||await apiFetch("/api/state");serverStateVersion=st.version||1;let nextStore;';
const SYNTHETIC_STORE_BOOT_SOURCE='nextStore.activeRole=currentUser.role;nextStore.audit=[];replaceWorkspaceStore(nextStore);';
const SYNTHETIC_RENDER_BOOT_SOURCE='renderAll();applyRoleUi();hideAuth();logEvent("APP_OPENED",{ruleset:"BW-2026.08.30-launch"});';
const SYNTHETIC_LANDING_BOOT_SOURCE='const landing=restoredView||roleLandingView(currentUser.role);if(landing&&roleCanView(landing))showView(landing,{roleRedirect:!restoredView});';
const SYNTHETIC_READY_BOOT_SOURCE='try{await loadServerState({restoreView:true});if(isWorkspaceRole(currentUser?.role))markWorkspaceReady()}';

function withRegulatorySqlGuard(env){
  if(!env?.DB||typeof env.DB.prepare!=="function")return env;
  const guardedDb=withRegulatoryRuleInsertFix(env.DB);
  return new Proxy(env,{
    get(target,prop,receiver){
      if(prop==="DB")return guardedDb;
      return Reflect.get(target,prop,receiver);
    }
  });
}

function logicalRequestPath(request){
  try{
    const url=new URL(request.url);
    if(url.pathname==="/"){
      const tunneled=url.searchParams.get("__thebe_api_path");
      if(tunneled)return String(tunneled);
    }
    if(url.pathname.startsWith("/__thebe_api/"))return `/api/${url.pathname.slice("/__thebe_api/".length)}`;
    if(url.pathname==="/__thebe_api")return "/api";
    return url.pathname;
  }catch{return ""}
}

function syntheticBootTraceRequested(request){
  try{
    if(String(request?.method||"").toUpperCase()!=="GET")return false;
    const url=new URL(request.url);
    if(url.pathname!=="/")return false;
    return [...SYNTHETIC_BOOT_TRACE_PARAMS].some(name=>url.searchParams.has(name));
  }catch{return false}
}

function uniqueSourceAnchor(source,needle){
  const first=source.indexOf(needle);
  return first>=0&&first===source.lastIndexOf(needle);
}

function injectSyntheticBootTrace(request,html){
  const source=String(html||"");
  if(!syntheticBootTraceRequested(request))return source;
  if(!uniqueSourceAnchor(source,SYNTHETIC_AUTH_ME_BOOT_SOURCE)||
    !uniqueSourceAnchor(source,SYNTHETIC_STATE_BOOT_SOURCE)||
    !uniqueSourceAnchor(source,SYNTHETIC_STORE_BOOT_SOURCE)||
    !uniqueSourceAnchor(source,SYNTHETIC_RENDER_BOOT_SOURCE)||
    !uniqueSourceAnchor(source,SYNTHETIC_LANDING_BOOT_SOURCE)||
    !uniqueSourceAnchor(source,SYNTHETIC_READY_BOOT_SOURCE))return source;
  return source
    .replace(
      SYNTHETIC_AUTH_ME_BOOT_SOURCE,
      `console.info("${SYNTHETIC_BOOT_TRACE_PREFIX} auth_me_start");const info=await productionApiClient.request("/api/auth/me");console.info("${SYNTHETIC_BOOT_TRACE_PREFIX} auth_me_complete");currentUser=`
    )
    .replace(
      SYNTHETIC_STATE_BOOT_SOURCE,
      `console.info("${SYNTHETIC_BOOT_TRACE_PREFIX} state_start");const st=consumeInitialWorkspaceState()||await apiFetch("/api/state");console.info("${SYNTHETIC_BOOT_TRACE_PREFIX} state_complete");serverStateVersion=st.version||1;let nextStore;`
    )
    .replace(
      SYNTHETIC_STORE_BOOT_SOURCE,
      `console.info("${SYNTHETIC_BOOT_TRACE_PREFIX} store_start");nextStore.activeRole=currentUser.role;nextStore.audit=[];replaceWorkspaceStore(nextStore);console.info("${SYNTHETIC_BOOT_TRACE_PREFIX} store_complete");`
    )
    .replace(
      SYNTHETIC_RENDER_BOOT_SOURCE,
      `console.info("${SYNTHETIC_BOOT_TRACE_PREFIX} render_start");renderAll();console.info("${SYNTHETIC_BOOT_TRACE_PREFIX} render_complete");applyRoleUi();console.info("${SYNTHETIC_BOOT_TRACE_PREFIX} role_ui_complete");hideAuth();console.info("${SYNTHETIC_BOOT_TRACE_PREFIX} reveal_complete");logEvent("APP_OPENED",{ruleset:"BW-2026.08.30-launch"});console.info("${SYNTHETIC_BOOT_TRACE_PREFIX} app_open_logged");`
    )
    .replace(
      SYNTHETIC_LANDING_BOOT_SOURCE,
      `console.info("${SYNTHETIC_BOOT_TRACE_PREFIX} landing_start");const landing=restoredView||roleLandingView(currentUser.role);if(landing&&roleCanView(landing))showView(landing,{roleRedirect:!restoredView});console.info("${SYNTHETIC_BOOT_TRACE_PREFIX} landing_complete");`
    )
    .replace(
      SYNTHETIC_READY_BOOT_SOURCE,
      `try{await loadServerState({restoreView:true});if(isWorkspaceRole(currentUser?.role)){console.info("${SYNTHETIC_BOOT_TRACE_PREFIX} workspace_ready_start");markWorkspaceReady();console.info("${SYNTHETIC_BOOT_TRACE_PREFIX} workspace_ready_complete")}}`
    );
}

async function delegatedAuthoritySchemaReady(env){
  if(!env?.DB)return false;
  try{
    await env.DB.prepare(`SELECT
      (SELECT COUNT(*) FROM agent_delegations) delegation_count,
      (SELECT COUNT(*) FROM agent_action_intents) intent_count,
      (SELECT COUNT(*) FROM agent_delegation_events) event_count,
      (SELECT COUNT(*) FROM agent_execution_grants) execution_grant_count,
      (SELECT COUNT(*) FROM agent_task_requests) task_request_count,
      (SELECT COUNT(*) FROM agent_internal_tasks) internal_task_count,
      (SELECT COUNT(*) FROM agent_execution_receipts) execution_receipt_count,
      (SELECT COUNT(*) FROM agent_jit_execution_permits) jit_execution_permit_count,
      (SELECT COUNT(*) FROM agent_persistent_tasks) persistent_task_count,
      (SELECT COUNT(*) FROM agent_observation_checkpoints) observation_checkpoint_count,
      (SELECT COUNT(*) FROM agent_observation_claims) observation_claim_count,
      (SELECT COUNT(*) FROM finance_customers) finance_customer_count,
      (SELECT COUNT(*) FROM finance_invoices) finance_invoice_count,
      (SELECT COUNT(*) FROM finance_invoice_allocations) finance_invoice_allocation_count,
      (SELECT COUNT(*) FROM finance_suppliers) finance_supplier_count,
      (SELECT COUNT(*) FROM finance_supplier_aliases) finance_supplier_alias_count,
      (SELECT COUNT(*) FROM finance_payables) finance_payable_count,
      (SELECT COUNT(*) FROM finance_payable_allocations) finance_payable_allocation_count,
      (SELECT COUNT(*) FROM agent_registry) agent_registry_count,
      (SELECT COUNT(*) FROM agent_authority_events) agent_authority_event_count,
      (SELECT COUNT(*) FROM agent_authority_drift_findings) agent_authority_drift_count,
      (SELECT COUNT(*) FROM business_memory_items) business_memory_item_count,
      (SELECT COUNT(*) FROM business_memory_events) business_memory_event_count,
      (SELECT COUNT(*) FROM property_assets) property_asset_count,
      (SELECT COUNT(*) FROM property_professional_valuations) property_professional_valuation_count,
      (SELECT COUNT(*) FROM property_valuation_evidence_links) property_valuation_evidence_link_count,
      (SELECT COUNT(*) FROM property_operating_snapshots) property_operating_snapshot_count,
      (SELECT COUNT(*) FROM property_valuation_service_requests) property_valuation_service_request_count,
      (SELECT COUNT(*) FROM property_valuation_service_events) property_valuation_service_event_count,
      (SELECT COUNT(*) FROM professional_credential_events) professional_credential_event_count,
      (SELECT COUNT(*) FROM agent_responsibilities) responsibility_count,
      (SELECT COUNT(*) FROM agent_responsibility_events) responsibility_event_count`).first();
    await env.DB.prepare("SELECT scheduled_for FROM agent_observation_checkpoints LIMIT 1").first();
    const occurrenceIndex=await env.DB.prepare("SELECT 1 ok FROM sqlite_master WHERE type='index' AND name='uq_agent_observation_checkpoint_occurrence' LIMIT 1").first();
    const schedulerIndex=await env.DB.prepare("SELECT 1 ok FROM sqlite_master WHERE type='index' AND name='agent_persistent_tasks_scheduler_due' LIMIT 1").first();
    const businessGoalObserver=await env.DB.prepare(`SELECT 1 ok FROM agent_registry
      WHERE agent_id='SYS-BIZ-OBS-001'
        AND canonical_name='business_goal_observer'
        AND actor_type='system_observer'
        AND authority_state='active'
        AND execution_capable=0
        AND owner_scope='platform'
      LIMIT 1`).first();
    return !!occurrenceIndex&&!!schedulerIndex&&!!businessGoalObserver&&await ledgerSchemaReady(env);
  }catch{return false}
}

async function hardenAuthenticatedColdStart(request,response){
  if(String(request?.method||"").toUpperCase()!=="GET")return response;
  const type=String(response?.headers?.get?.("content-type")||"").toLowerCase();
  if(!type.includes("text/html"))return response;
  let html;
  try{html=await response.clone().text()}catch{return response}
  const hasLegacyRender=html.includes(COLD_START_REDUNDANT_RENDER);
  const hasGuardedRender=html.includes(COLD_START_GUARDED_RENDER);
  const traceRequested=syntheticBootTraceRequested(request);
  if(!hasLegacyRender&&(!hasGuardedRender||!traceRequested))return response;
  const guarded=hasLegacyRender?html.replace(COLD_START_REDUNDANT_RENDER,COLD_START_GUARDED_RENDER):html;
  const hardened=traceRequested?injectSyntheticBootTrace(request,guarded):guarded;
  const headers=new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("etag");
  headers.set("x-thebe-cold-start-guard","role-redirect-v1");
  if(hardened!==guarded)headers.set("x-thebe-synthetic-boot-trace","auth-state-render-v4");
  return new Response(hardened,{status:response.status,statusText:response.statusText,headers});
}

async function enhanceReadiness(request,env,response){
  if(request.method!=="GET"||logicalRequestPath(request)!=="/api/ready")return response;
  let body;
  try{body=await response.clone().json()}catch{return response}
  const authoritySchemaReady=await delegatedAuthoritySchemaReady(env);
  const pop=await observePopSchema(env);
  const coreSchemaReady=body?.schemaReady===true;
  const schemaReady=coreSchemaReady&&authoritySchemaReady;
  const next={
    ...body,
    schemaReady,
    coreSchemaReady,
    agenticAuthoritySchemaReady:authoritySchemaReady,
    latestSchemaDelta:V81_SCHEMA_DELTA,
    latestSchemaDeltaMeaning:"declared_release_tip",
    popSchemaReady:pop.popSchemaReady,
    popSchemaStatus:pop.popSchemaStatus
  };
  if(!schemaReady&&!next.error)next.error="schema_outdated";
  const headers=new Headers(response.headers);
  headers.set("content-type","application/json; charset=utf-8");
  headers.set("cache-control","no-store");
  return new Response(JSON.stringify(next),{
    status:schemaReady?response.status:503,
    statusText:response.statusText,
    headers
  });
}

const agenticRuntime={
  async fetch(request,env,ctx){
    const logicalPath=logicalRequestPath(request);
    const liveCoreFetch=(innerRequest,innerEnv=env,innerCtx=ctx)=>base.fetch(innerRequest,innerEnv,innerCtx);
    const liveTaskFetch=(innerRequest,innerEnv=env)=>handleJitCapabilityGovernanceRequest({
      request:innerRequest,
      logicalPath:logicalRequestPath(innerRequest),
      env:innerEnv
    });
    const previewDelegateRequest=innerRequest=>handleAgenticLiveVoiceRequest({
      request:innerRequest,
      logicalPath:"/api/agentic/live/delegation",
      env,ctx,
      coreFetch:liveCoreFetch,
      taskFetch:liveTaskFetch
    });
    const livePreviewResponse=await handleAgenticLivePreviewRequest({request,logicalPath,env,delegateRequest:previewDelegateRequest});
    if(livePreviewResponse)return livePreviewResponse;
    const liveVoiceResponse=await handleAgenticLiveVoiceRequest({
      request,logicalPath,env,ctx,
      coreFetch:liveCoreFetch,
      taskFetch:liveTaskFetch
    });
    if(liveVoiceResponse)return liveVoiceResponse;
    const whatsappResponse=await handleAgenticWhatsAppRequest({request,logicalPath,env});
    if(whatsappResponse)return whatsappResponse;
    const financeReconciliationResponse=await handleAgenticFinanceReconciliationRequest({request,logicalPath,env});
    if(financeReconciliationResponse)return financeReconciliationResponse;
    const internalAutonomyResponse=await handleInternalAutonomyRequest({request,logicalPath,env});
    if(internalAutonomyResponse)return internalAutonomyResponse;
    const persistentTaskResponse=await handleAgenticPersistentTaskRequest({request,logicalPath,env});
    if(persistentTaskResponse)return persistentTaskResponse;
    const responsibilityCommandResponse=await handleAgenticResponsibilityCommand({request,logicalPath,env});
    if(responsibilityCommandResponse)return responsibilityCommandResponse;
    if(isWorkspaceAgentAdvisoryPath(logicalPath)) {
      // Browser preview gating is not enough: the APIs themselves must be
      // invisible in production or unqualified/no-route staging. No fallback
      // to another Agent handler, logical-path tunnel or production backend.
      if(!workspaceAgentAdvisoryApiAllowed({env,request,logicalPath})) {
        return new Response(JSON.stringify({error:"not_found"}),{
          status:404,headers:{"content-type":"application/json; charset=utf-8",
            "cache-control":"no-store","x-content-type-options":"nosniff"}
        });
      }
      const workspaceTaskResponse=await handleWorkspaceAgentTasksRequest({request,logicalPath,env});
      return workspaceTaskResponse || new Response(JSON.stringify({error:"not_found"}),{
        status:404,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}
      });
    }
    const responsibilityResponse=await handleAgenticResponsibilityRequest({request,logicalPath,env});
    if(responsibilityResponse)return responsibilityResponse;
    const controlPlaneResponse=await handleAgenticControlPlaneRequest({request,logicalPath,env});
    if(controlPlaneResponse)return controlPlaneResponse;
    if(request.method==="GET"&&logicalPath===DAILY_BRIEF_PATH){
      const ownerEnv=withPlatformOwnerAdminEnv(env);
      const ownerRequest=await preparePlatformOwnerLogin(request,ownerEnv);
      const ownerResponse=await ownerAttentionDailyBrief({
        request:ownerRequest,
        env:ownerEnv,
        ctx,
        coreFetch:liveCoreFetch
      });
      const runtimeResponse=await applyClientRuntimeIdentity(ownerRequest,ownerResponse);
      return enhanceReadiness(ownerRequest,ownerEnv,runtimeResponse);
    }
    const dispatchResponse=await handleEmployeeDispatchRequest({request,logicalPath,env});
    if(dispatchResponse)return dispatchResponse;
    const taskExecutionResponse=await handleJitCapabilityGovernanceRequest({request,logicalPath,env})
      ??await handleAgenticTaskExecutionRequest({request,logicalPath,env});
    if(taskExecutionResponse)return taskExecutionResponse;
    const authorityResponse=await handleAgenticAuthorityRequest({request,logicalPath,env});
    if(authorityResponse)return authorityResponse;
    env=withPlatformOwnerAdminEnv(env);
    request=await preparePlatformOwnerLogin(request,env);
    env=withRegulatorySqlGuard(env);
    const response=await base.fetch(request,env,ctx);
    const runtimeResponse=await applyClientRuntimeIdentity(request,response);
    const hardenedResponse=await hardenAuthenticatedColdStart(request,runtimeResponse);
    if(hardenedResponse!==runtimeResponse)return enhanceReadiness(request,env,hardenedResponse);
    return enhanceReadiness(request,env,runtimeResponse);
  },
  async scheduled(event,env,ctx){
    env=withRegulatorySqlGuard(env);
    // The minute dispatch schedule must never run the daily platform sweeps.
    if(event.cron==="* * * * *"){
      ctx.waitUntil(runEmployeeDispatchSweep(env).catch(()=>console.error("employee_dispatch_unavailable")));
      return;
    }
    ctx.waitUntil(runDueInternalAutonomy(env).catch(()=>console.error("internal_autonomy_run_unavailable")));
    return base.scheduled(event,env,ctx);
  }
};

const attachmentRuntime=withReportAttachments(agenticRuntime,{logicalRequestPath});
export default {
  ...attachmentRuntime,
  async fetch(request,env,ctx){
    const logicalPath=logicalRequestPath(request);
    // Deny *before* report attachments, paused-write auth, voice, payments,
    // autonomy, WhatsApp or any other Agent handler can process this path.
    // The inner handler repeats the gate before doing authenticated SELECTs.
    const denied=denyUnqualifiedWorkspaceAgentApi({env,request,logicalPath});
    if(denied)return denied;
    const paused=await guardPausedWorkspaceWrites(request,env,{logicalPath,authenticate:authenticateWorkspaceSession});
    return paused||attachmentRuntime.fetch(request,env,ctx);
  }
};

export {delegatedAuthoritySchemaReady,enhanceReadiness,hardenAuthenticatedColdStart,injectSyntheticBootTrace,logicalRequestPath,syntheticBootTraceRequested,V81_SCHEMA_DELTA,withRegulatorySqlGuard};
