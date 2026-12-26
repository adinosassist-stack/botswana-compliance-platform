import {associationForProposal,buildOutcomeAssociations,rankOutcomeInformedProposals} from "./agentic-learning.js";
import {buildSingleAgentOrchestration,verifyOrchestratedProposals} from "./agent-orchestration.js";
import {buildContinuationCheckpoint,buildResumeContext,verifyContinuationCheckpoint} from "./agent-continuation.js";
import {buildAgentReadToolContext,executeAgentReadTool,evaluateReadRuntime} from "./agent-read-tools.js";
import {buildBusinessContext} from "./business-context.js";
import {handleProductionDraftPdf} from "../../server/ai-export-production-draft-download.js";
import {PRODUCTION_PDF_PATH} from "./ai-export-production-draft-source.js";
import {handleGeneralAiRoute} from "./general-ai-route.js";
import {extractSpendWhatIfMinor,simulateWeeklySpendDecision} from "./money-intelligence.js";

const MAX_BODY_BYTES=8192;
const MAX_PROPOSALS=8;
const HIGH_RISK_TERMS=/\b(payment|payroll|salary|terminate|dismiss|fire|file|filing|submit|sign|signature|transfer|refund|debit|credit|journal|tax return|burs|cipa)\b/i;
const CONTROLLED_ACTION_TERMS=/\b(send|notify|remind|schedule|draft|prepare|request|follow up|follow-up)\b/i;
const PROHIBITED_AUTONOMY=Object.freeze([
  "payments_and_transfers",
  "payroll_and_salary_changes",
  "tax_or_regulatory_filing",
  "contract_or_signature_commitment",
  "employee_discipline_or_termination",
  "accounting_journal_posting",
  "refunds_or_customer_debits"
]);
const text=(value,max=500)=>String(value??"").trim().slice(0,max);
const json=(body,status=200,headers={})=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff",...headers}});
const id=()=>crypto.randomUUID();

function cookie(request,name){
  const raw=request.headers.get("cookie")||"";
  for(const part of raw.split(";")){
    const [key,...rest]=part.trim().split("=");
    if(key===name)return decodeURIComponent(rest.join("="));
  }
  return null;
}

async function hmacHex(secret,value){
  const encoder=new TextEncoder();
  const key=await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const signature=await crypto.subtle.sign("HMAC",key,encoder.encode(value));
  return [...new Uint8Array(signature)].map(byte=>byte.toString(16).padStart(2,"0")).join("");
}

async function authenticate(request,env){
  const raw=cookie(request,"__Host-bw_session")||cookie(request,"bw_session");
  const secret=String(env?.SESSION_SECRET||"");
  if(!raw||!secret||!env?.DB)return null;
  const tokenHash=await hmacHex(secret,raw);
  const row=await env.DB.prepare(`SELECT s.user_id,s.tenant_id,s.csrf_token,m.role,u.email
    FROM sessions s
    JOIN users u ON u.id=s.user_id
    JOIN memberships m ON m.user_id=s.user_id AND m.tenant_id=s.tenant_id AND m.status='active'
    WHERE s.token_hash=? AND s.session_generation=u.session_generation AND s.expires_at>CURRENT_TIMESTAMP
    LIMIT 1`).bind(tokenHash).first();
  return row||null;
}

function originAllowed(request,env){
  const origin=text(request.headers.get("origin"),300);
  if(!origin)return true;
  try{
    const expected=new URL(String(env?.PUBLIC_ORIGIN||env?.PUBLIC_APP_URL||""));
    return new URL(origin).origin===expected.origin;
  }catch{return false}
}

function csrfAllowed(request,auth){
  const supplied=String(request.headers.get("x-csrf-token")||"");
  const expected=String(auth?.csrf_token||"");
  return !!supplied&&!!expected&&supplied===expected;
}

function roleAllowed(auth,...roles){return roles.includes(String(auth?.role||"").toLowerCase())}

async function readJson(request){
  const encoding=String(request.headers.get("content-encoding")||"").trim().toLowerCase();
  if(encoding&&encoding!=="identity")throw new Error("unsupported_content_encoding");
  const declared=Number(request.headers.get("content-length")||0);
  if(Number.isFinite(declared)&&declared>MAX_BODY_BYTES)throw new Error("request_too_large");
  const raw=await request.text();
  if(new TextEncoder().encode(raw).byteLength>MAX_BODY_BYTES)throw new Error("request_too_large");
  if(!raw)return {};
  try{return JSON.parse(raw)}catch{throw new Error("invalid_json")}
}

function requestBodyErrorStatus(error){
  if(error?.message==="request_too_large")return 413;
  if(error?.message==="unsupported_content_encoding")return 415;
  return 400;
}
async function safeFirst(env,sql,bindings=[]){
  try{return await env.DB.prepare(sql).bind(...bindings).first()}catch{return null}
}

function sourceAvailable(operations,key){
  if(operations?.restricted===true)return false;
  const explicit=operations?.sourceStatus?.[key]?.available;
  if(explicit===true)return true;
  if(explicit===false)return false;
  return operations?.available!==false;
}
function nullableNumber(value){
  if(value==null)return null;
  const n=Number(value);return Number.isFinite(n)?n:null;
}
function nonNegativeKnown(value){
  const n=nullableNumber(value);return n==null?null:Math.max(0,n);
}

function workspaceObservationFromContext(context,actorRole){
  const market=context?.market||{},finance=context?.finance||{},reconciliation=finance.reconciliation||{},receivables=finance.receivables||{},today=finance.today||{};
  const operations=context?.operations||{},roleScope=context?.roleScope||{},compliance=context?.compliance||{};
  const workflowAvailable=sourceAvailable(operations,"workflowJobs");
  const summaryAvailable=sourceAvailable(operations,"dailyOperations");
  const performanceAvailable=sourceAvailable(operations,"performanceInsights");
  const allOperationsAvailable=workflowAvailable&&summaryAvailable&&performanceAvailable;
  const performance=operations?.restricted===true
    ?{restricted:true}
    :{
      available:performanceAvailable,
      unavailable:!performanceAvailable,
      sourceStatus:operations.sourceStatus?.performanceInsights||null,
      openSignals:performanceAvailable?nullableNumber(operations.openPerformanceSignals):null,
      criticalSignals:performanceAvailable?nullableNumber(operations.criticalPerformanceSignals):null,
      warningSignals:performanceAvailable?nullableNumber(operations.warningPerformanceSignals):null,
      latestSignalAt:performanceAvailable?(operations.latestPerformanceSignalAt||null):null
    };
  return {
    observedAt:context?.observedAt,
    market:context?.market,
    roleScope:Object.freeze({
      actorRole:String(actorRole||"").toLowerCase(),
      businessHealth:roleScope.managementContext===true,
      operations:roleScope.managementContext===true,
      operationsDataAvailable:allOperationsAvailable,
      finance:true,
      compliance:true
    }),
    finance:{
      currency:String(market.currency||finance.currency||""),
      cashPositionAvailable:finance.cashPositionAvailable===true||(finance.cashPositionAvailable==null&&finance.cashPositionMinor!=null),
      cashPositionMinor:finance.cashPositionAvailable===false||finance.cashPositionMinor==null?null:Number(finance.cashPositionMinor),
      accountCount:Number(finance.accountCount??(Array.isArray(finance.accounts)?finance.accounts.length:0)),
      reconciliationExceptions:Number(reconciliation.unresolvedCount||0),
      reconciliationExposureMinor:Number(reconciliation.unresolvedExposureMinor||0),
      latestReconciliationAt:reconciliation?.lastRun?.created_at||null,
      receivablesOutstandingMinor:Number(receivables.outstandingMinor||0),
      receivablesOverdueMinor:Number(receivables.overdueMinor||0),
      receivablesOverdueCustomers:Number(receivables.overdueCustomerCount||0),
      positiveInflowTodayMinor:Number(today.positiveInflowMinor||0),
      customerCollectionsTodayMinor:Number(today.customerCollectionMinor||0)
    },
    operations:operations?.restricted===true
      ?{restricted:true}
      :{
        available:workflowAvailable&&summaryAvailable,
        unavailable:!(workflowAvailable&&summaryAvailable),
        sourceStatus:operations.sourceStatus||null,
        pendingWorkflowCount:workflowAvailable?nullableNumber(operations.pendingWorkflowCount):null,
        failedWorkflowCount:workflowAvailable?nullableNumber(operations.failedWorkflowCount):null,
        nextWorkflowDueAt:workflowAvailable?(operations.nextWorkflowDueAt||null):null,
        latestSummaryDate:summaryAvailable?(operations.latestSummaryDate||null):null,
        latestSummaryMode:summaryAvailable?(operations.latestSummaryMode||null):null,
        latestCoverage:summaryAvailable?nullableNumber(operations.latestCoverage):null
      },
    performance,
    compliance:{
      available:compliance?.obligationsAvailable!==false,
      unavailable:compliance?.obligationsAvailable===false,
      sourceStatus:compliance?.sourceStatus||context?.provenance?.availability?.compliance||null,
      overdueCount:compliance?.obligationsAvailable===false?null:nullableNumber(compliance.overdueCount),
      dueWithin14Days:compliance?.obligationsAvailable===false?null:nullableNumber(compliance.dueWithin14Days),
      nextDueAt:compliance?.obligationsAvailable===false?null:(compliance.nextDueAt||null)
    },
    businessContext:{
      version:context?.version,
      businessDate:context?.businessDate,
      market:context?.market,
      identity:context?.identity,
      language:context?.language,
      memory:context?.memory,
      sales:context?.sales,
      moneyIntelligence:Object.freeze({
        version:context?.moneyIntelligence?.version||null,
        spendEnvelope:context?.moneyIntelligence?.spendEnvelope||null
      }),
      provenance:context?.provenance,
      channelParity:"web_voice_whatsapp"
    }
  };
}

async function observeWorkspace(env,tenantId,actorRole){
  const context=await buildBusinessContext(env,tenantId,{actorRole});
  return workspaceObservationFromContext(context,actorRole);
}

function deterministicSimulation(observation){
  const cashPositionAvailable=observation?.finance?.cashPositionAvailable!==false&&observation?.finance?.cashPositionMinor!=null;
  const cash=cashPositionAvailable?Number(observation.finance.cashPositionMinor):null;
  const reconciliationExposure=Math.max(0,Number(observation?.finance?.reconciliationExposureMinor||0));
  const pending=nonNegativeKnown(observation?.operations?.pendingWorkflowCount);
  const failed=nonNegativeKnown(observation?.operations?.failedWorkflowCount);
  const overdue=nonNegativeKnown(observation?.compliance?.overdueCount);
  const complianceAvailable=observation?.compliance?.available!==false&&overdue!==null;
  const critical=nonNegativeKnown(observation?.performance?.criticalSignals);
  const operationalSignalsAvailable=observation?.operations?.restricted!==true&&observation?.performance?.restricted!==true&&observation?.operations?.available!==false&&observation?.performance?.available!==false&&pending!=null&&failed!=null&&critical!=null;
  return {
    type:"deterministic_non_mutating",
    currency:String(observation?.market?.currency||observation?.finance?.currency||""),
    cashStress:{available:cashPositionAvailable,recordedCashMinor:cash,reconciliationExposureMinor:reconciliationExposure,exposureAdjustedCashMinor:cash==null?null:cash-reconciliationExposure},
    operatingLoad:{available:operationalSignalsAvailable&&complianceAvailable,operationsAvailable:operationalSignalsAvailable,complianceAvailable,pendingWorkflowCount:pending,failedWorkflowCount:failed,overdueComplianceCount:overdue,criticalPerformanceSignals:critical},
    pressureScore:operationalSignalsAvailable&&complianceAvailable?Math.min(100,failed*20+overdue*15+critical*15+Math.min(pending,20)*2):null,
    assumptions:[
      "Reconciliation exposure is treated as downside uncertainty, not a forecasted loss.",
      "Pressure score is a deterministic triage aid and not a financial, legal or employment decision.",
      "Unavailable operational sources remain unknown and are never converted into reassuring zeroes.",
      "Unavailable compliance sources remain unknown and are never converted into reassuring zeroes.",
      "No simulation output changes business records or authorizes execution."
    ]
  };
}

function deterministicFallback(observation){
  const actions=[];
  const operationsUnavailable=observation?.operations?.restricted!==true&&observation?.operations?.available===false;
  const performanceUnavailable=observation?.performance?.restricted!==true&&observation?.performance?.available===false;
  const complianceUnavailable=observation?.compliance?.available===false||observation?.compliance?.overdueCount==null;
  const cashPositionUnavailable=observation?.finance?.cashPositionAvailable===false||observation?.finance?.cashPositionMinor==null;
  if(cashPositionUnavailable)actions.push({title:"Set up a Finance Core account to confirm cash",reason:"No active Finance Core account is recorded. The cash position is unknown, not zero; add an account and record its opening balance before relying on cash analysis.",priority:"medium",sourceRefs:["finance_accounts"]});
  if(operationsUnavailable||performanceUnavailable){
    actions.push({title:"Verify operational data availability",reason:"One or more authoritative operational sources could not be read. Workflow or performance counts are unknown, not zero, until those source reads recover.",priority:"high",sourceRefs:["workflow_jobs","daily_operations_summaries","performance_insights"]});
  }
  if(observation?.finance?.reconciliationExceptions>0){
    actions.push({title:"Review reconciliation exceptions",reason:`${observation.finance.reconciliationExceptions} reconciliation exception(s) remain unresolved.`,priority:"high",sourceRefs:["finance_reconciliation"]});
  }
  if(observation?.operations?.failedWorkflowCount!=null&&Number(observation.operations.failedWorkflowCount)>0){
    actions.push({title:"Review failed workflows",reason:`${observation.operations.failedWorkflowCount} workflow job(s) are in a failed state.`,priority:"high",sourceRefs:["workflow_jobs"]});
  }
  if(!observation?.finance?.latestReconciliationAt){
    actions.push({title:"Run the first finance reconciliation",reason:"No reconciliation snapshot is available yet, so finance certainty is limited.",priority:"medium",sourceRefs:["finance_reconciliation"]});
  }
  if(Number(observation?.compliance?.overdueCount||0)>0){
    actions.push({title:"Review overdue compliance obligations",reason:`${observation.compliance.overdueCount} compliance obligation(s) are overdue and require human review.`,priority:"high",sourceRefs:["compliance_obligations"]});
  }
  if(complianceUnavailable){
    actions.push({title:"Verify compliance data availability",reason:"The authoritative compliance-obligations source could not be read. Overdue and due-soon counts are unknown, not zero, until the source recovers.",priority:"high",sourceRefs:["compliance_obligations"]});
  }
  if(observation?.performance?.criticalSignals!=null&&Number(observation.performance.criticalSignals)>0){
    actions.push({title:"Review critical performance signals",reason:`${observation.performance.criticalSignals} critical operating signal(s) are open. Check source reports before acting.`,priority:"high",sourceRefs:["performance_insights"]});
  }
  if(!actions.length){
    actions.push({title:"Review the current owner brief",reason:"No deterministic exception crossed the Stage 1 agent threshold. Review the latest operating signals before choosing the next action.",priority:"low",sourceRefs:["workspace_observation"]});
  }
  return {answer:"Thebe generated a governed plan from current workspace signals. No autonomous business mutation was performed.",confidence:(operationsUnavailable||performanceUnavailable||complianceUnavailable||cashPositionUnavailable)?"low":"medium",actions,caveats:["Human approval is required before any consequential action."],sourceRefs:actions.flatMap(x=>x.sourceRefs||[])};
}

function advisorContextDisclosure(data){
  const rawAvailability=data?.contextAvailability&&typeof data.contextAvailability==="object"?data.contextAvailability:{};
  const rawState=text(rawAvailability.financeAndBusiness,40).toLowerCase();
  const financeAndBusiness=["available","unavailable","role_restricted"].includes(rawState)?rawState:"unknown";
  const rawCompaction=data?.contextCompaction&&typeof data.contextCompaction==="object"?data.contextCompaction:{};
  const contextCompaction=Object.freeze({
    applied:rawCompaction.applied===true,
    stage:text(rawCompaction.stage,40)||null
  });
  const reason=text(rawAvailability.financeAndBusinessReason,120)||
    (financeAndBusiness==="unknown"?"advisor_context_unverified":null);
  return Object.freeze({
    contextAvailability:Object.freeze({
      financeAndBusiness,
      financeAndBusinessComplete:rawAvailability.financeAndBusinessComplete===true,
      financeAndBusinessReason:reason,
      contextCompaction:text(rawAvailability.contextCompaction,40)||null,
      contextComplete:rawAvailability.contextComplete===true
    }),
    contextCompaction
  });
}

async function runAdvisor({request,env,ctx,coreFetch,runId,goal,observation,orchestration,readTools,continuationContext=null}){
  // The advisor builds fresh, role-scoped workspace evidence and language policy
  // on the server. Its public question contract is 1000 characters; duplicating
  // READ_TOOLS/OBSERVATION here exceeded that limit and forced every plan to fallback.
  const continuation=continuationContext?` Previous plan summary (context only): ${text(continuationContext.priorSummary,250)} Re-observe current state; do not reuse prior approvals or inherit execution authority.`:"";
  const question=text(`${goal}${continuation}`,1000);
  const target=new URL("/api/ai/advisor",request.url);
  const headers=new Headers({"content-type":"application/json","accept":"application/json","idempotency-key":`agentic-plan-${runId}`});
  const cookieHeader=request.headers.get("cookie");if(cookieHeader)headers.set("cookie",cookieHeader);
  const csrf=request.headers.get("x-csrf-token");if(csrf)headers.set("x-csrf-token",csrf);
  const origin=request.headers.get("origin");if(origin)headers.set("origin",origin);
  try{
    const response=await coreFetch(new Request(target.toString(),{method:"POST",headers,body:JSON.stringify({mode:"next_actions",question})}),env,ctx);
    if(!response.ok){
      const disclosure=advisorContextDisclosure(null);
      return {result:deterministicFallback(observation),...disclosure,generationMode:"deterministic_fallback",advisorStatus:response.status};
    }
    const data=await response.json();
    const result=data?.result||data;
    if(!result||typeof result!=="object"){
      const disclosure=advisorContextDisclosure(data);
      return {result:deterministicFallback(observation),...disclosure,generationMode:"deterministic_fallback",advisorStatus:200};
    }
    const references=(Array.isArray(data.references)?data.references:[]).slice(0,30).map(item=>({ref:text(item.ref,120),label:text(item.label,240)})).filter(item=>item.ref);
    const contextDisclosure=advisorContextDisclosure(data);
    return {result,references,contextAvailability:contextDisclosure.contextAvailability,contextCompaction:contextDisclosure.contextCompaction,generationMode:data.generationMode==="workers_ai"?"governed_ai_advisor":"deterministic_fallback",advisorStatus:200};
  }catch{
    const disclosure=advisorContextDisclosure(null);
    return {result:deterministicFallback(observation),...disclosure,generationMode:"deterministic_fallback",advisorStatus:0};
  }
}

function classifyProposal(action){
  const combined=`${action?.title||""} ${action?.reason||""}`;
  if(HIGH_RISK_TERMS.test(combined))return {risk:"high",authority:"human_only",executionPolicy:"prohibited_autonomy"};
  if(CONTROLLED_ACTION_TERMS.test(combined))return {risk:"medium",authority:"approval_required",executionPolicy:"not_executable_stage_1"};
  return {risk:"low",authority:"recommendation_only",executionPolicy:"not_executable_stage_1"};
}

function normalizeProposals(actions=[]){
  return (Array.isArray(actions)?actions:[]).slice(0,MAX_PROPOSALS).map((action,index)=>{
    const policy=classifyProposal(action);
    return {
      ordinal:index+1,
      title:text(action?.title||"Review recommended action",180),
      reason:text(action?.reason||"Generated from current workspace signals.",700),
      priority:["low","medium","high"].includes(String(action?.priority))?String(action.priority):"medium",
      sourceRefs:Array.isArray(action?.sourceRefs)?action.sourceRefs.map(x=>text(x,120)).filter(Boolean).slice(0,12):[],
      ...policy
    };
  });
}

async function loadOutcomeAssociations(env,tenantId){
  try{
    const rows=await env.DB.prepare(`SELECT refs.source_ref source_ref,
      COUNT(*) evidence_count,
      SUM(CASE WHEN o.outcome_status IN ('improved','resolved') THEN 1 ELSE 0 END) positive_count,
      SUM(CASE WHEN o.outcome_status='worsened' THEN 1 ELSE 0 END) negative_count,
      SUM(CASE WHEN o.outcome_status='unchanged' THEN 1 ELSE 0 END) unchanged_count
      FROM agentic_outcomes o
      JOIN (
        SELECT DISTINCT p0.id proposal_id,p0.tenant_id,ref.value source_ref
        FROM agentic_proposals p0
        JOIN json_each(p0.source_refs_json) ref
        WHERE p0.tenant_id=?
      ) refs ON refs.proposal_id=o.proposal_id AND refs.tenant_id=o.tenant_id
      WHERE o.tenant_id=?
        AND o.outcome_status IN ('improved','resolved','worsened','unchanged')
        AND o.created_at>=datetime('now','-180 days')
        AND o.id=(SELECT o2.id FROM agentic_outcomes o2
          WHERE o2.tenant_id=o.tenant_id AND o2.proposal_id=o.proposal_id
          ORDER BY o2.created_at DESC,o2.id DESC LIMIT 1)
      GROUP BY refs.source_ref
      ORDER BY evidence_count DESC,source_ref ASC
      LIMIT 64`).bind(tenantId,tenantId).all();
    return buildOutcomeAssociations(rows.results||[]);
  }catch{return {}}
}

async function appendEvent(env,{tenantId,runId,proposalId=null,eventType,actorUserId,detail={}}){
  await env.DB.prepare(`INSERT INTO agentic_events(id,tenant_id,run_id,proposal_id,event_type,actor_user_id,detail_json)
    VALUES(?,?,?,?,?,?,?)`).bind(id(),tenantId,runId,proposalId,eventType,actorUserId,JSON.stringify(detail)).run();
}

function parseJsonObject(value){
  try{const parsed=JSON.parse(String(value||"{}"));return parsed&&typeof parsed==="object"&&!Array.isArray(parsed)?parsed:{}}
  catch{return {}}
}

function parseJsonArray(value){
  try{const parsed=JSON.parse(String(value||"[]"));return Array.isArray(parsed)?parsed:[]}
  catch{return []}
}

async function loadRunBundle(env,auth,runId){
  const run=await safeFirst(env,`SELECT id,goal,status,generation_mode,confidence,summary,observation_json,created_at
    FROM agentic_runs WHERE id=? AND tenant_id=? LIMIT 1`,[runId,auth.tenant_id]);
  if(!run)return null;
  const proposalRows=await env.DB.prepare(`SELECT id,ordinal,title,reason,priority,risk,authority,execution_policy,source_refs_json,status,created_at
    FROM agentic_proposals WHERE tenant_id=? AND run_id=? ORDER BY ordinal`).bind(auth.tenant_id,runId).all();
  const proposals=(proposalRows.results||[]).map(row=>({
    ...row,
    sourceRefs:parseJsonArray(row.source_refs_json),
    source_refs_json:undefined
  }));
  return {run:{...run,observation:parseJsonObject(run.observation_json)},proposals};
}

async function loadContinuation(env,auth,runId){
  const bundle=await loadRunBundle(env,auth,runId);
  if(!bundle)return {error:"agentic_run_not_found",status:404};
  const event=await safeFirst(env,`SELECT detail_json,occurred_at FROM agentic_events
    WHERE tenant_id=? AND run_id=? AND
      (event_type='RUN_CHECKPOINTED' OR (event_type='PLAN_GENERATED' AND json_type(detail_json,'$.checkpoint')='object'))
    ORDER BY occurred_at DESC,id DESC LIMIT 1`,[auth.tenant_id,runId]);
  if(event){
    const detail=parseJsonObject(event.detail_json);
    const checkpoint=detail.checkpoint||detail;
    const verified=await verifyContinuationCheckpoint(checkpoint);
    if(verified.valid!==true)return {error:"agentic_checkpoint_invalid",status:409,code:verified.code};
    return {bundle,checkpoint,synthesized:false};
  }
  const observation=bundle.run.observation||{};
  const checkpoint=await buildContinuationCheckpoint({
    runId:bundle.run.id,
    goal:bundle.run.goal,
    summary:bundle.run.summary,
    confidence:bundle.run.confidence,
    observation,
    orchestration:observation.orchestration||{},
    proposals:bundle.proposals,
    createdAt:bundle.run.created_at,
    source:"synthesized_from_run"
  });
  return {bundle,checkpoint,synthesized:true};
}

async function createPlan({request,env,ctx,coreFetch,auth,goalOverride=null,continuationFrom=null}){
  let body;try{body=await readJson(request)}catch(error){return json({error:error.message},requestBodyErrorStatus(error))}
  const goal=text(goalOverride||body?.goal||"Protect the business and identify the safest next actions.",500);
  const runId=id(),observation=await observeWorkspace(env,auth.tenant_id,auth.role);
  const proposedSpendMinor=roleAllowed(auth,"owner","manager")?extractSpendWhatIfMinor(goal,{marketCode:observation?.market?.code}):null;
  if(proposedSpendMinor!=null){
    observation.spendWhatIf=simulateWeeklySpendDecision({
      spendEnvelope:observation?.businessContext?.moneyIntelligence?.spendEnvelope||{},
      proposedSpendMinor,
      label:"Agentic request amount"
    });
  }
  const readTools=await buildAgentReadToolContext({env,auth});
  observation.readTools=readTools;
  observation.simulation=deterministicSimulation(observation);
  const continuationContext=continuationFrom?buildResumeContext(continuationFrom):null;
  if(continuationContext){
    observation.continuation={
      version:continuationContext.continuationVersion,
      parentRunId:continuationContext.parentRunId,
      checkpointDigest:continuationContext.checkpointDigest,
      freshObservationRequired:true,
      approvalsReusable:false,
      executionAuthorityInherited:false
    };
  }
  const orchestration=buildSingleAgentOrchestration({goal,observation,additionalSourceRefs:readTools.sourceRefs});
  observation.orchestration=orchestration;
  const advisor=await runAdvisor({request,env,ctx,coreFetch,runId,goal,observation,orchestration,readTools,continuationContext});
  const normalizedProposals=normalizeProposals(advisor.result?.actions);
  // These reference labels come from the trusted advisor's server-built catalog,
  // not from model-provided sourceRefs. Preserve them without verifying claims.
  observation.advisorReferences=advisor.references||[];
  const verified=verifyOrchestratedProposals(normalizedProposals,{
    ...orchestration,
    allowedSourceRefs:[...orchestration.allowedSourceRefs,...observation.advisorReferences.map(item=>item.ref)]
  });
  const outcomeAssociations=await loadOutcomeAssociations(env,auth.tenant_id);
  const proposals=rankOutcomeInformedProposals(verified.proposals,outcomeAssociations);
  observation.verification=verified.summary;
  observation.learning={
    type:"non_causal_outcome_association",
    causal:false,
    evidenceWindowDays:180,
    minimumEvidencePerSource:3,
    sourceCount:Object.keys(outcomeAssociations).length,
    authorityEffect:"none",
    executionEffect:"none"
  };
  const summary=text(advisor.result?.answer||"Governed plan generated.",3000);
  const confidence=verified.summary.ungrounded>0?"low":["low","medium","high"].includes(String(advisor.result?.confidence))?String(advisor.result.confidence):"medium";
  const savedProposals=proposals.map(item=>({...item,id:id(),status:"pending"}));
  const checkpoint=await buildContinuationCheckpoint({
    runId,goal,summary,confidence,observation,orchestration,proposals:savedProposals,
    createdAt:new Date().toISOString(),source:"run_checkpoint"
  });
  const checkpointVerification=await verifyContinuationCheckpoint(checkpoint);
  if(checkpointVerification.valid!==true)return json({error:"agentic_checkpoint_generation_failed",code:checkpointVerification.code},500);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO agentic_runs(id,tenant_id,requested_by_user_id,goal,status,generation_mode,confidence,observation_json,summary)
      VALUES(?,?,?,?, 'completed',?,?,?,?)`).bind(runId,auth.tenant_id,auth.user_id,goal,advisor.generationMode,confidence,JSON.stringify(observation),summary),
    ...savedProposals.map(item=>env.DB.prepare(`INSERT INTO agentic_proposals(id,tenant_id,run_id,ordinal,title,reason,priority,risk,authority,execution_policy,source_refs_json,status)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,'pending')`).bind(item.id,auth.tenant_id,runId,item.ordinal,item.title,item.reason,item.priority,item.risk,item.authority,item.executionPolicy,JSON.stringify(item.sourceRefs))),
    env.DB.prepare(`INSERT INTO agentic_events(id,tenant_id,run_id,proposal_id,event_type,actor_user_id,detail_json)
      VALUES(?,?,?,NULL,'PLAN_GENERATED',?,?)`).bind(id(),auth.tenant_id,runId,auth.user_id,JSON.stringify({
        goal,generationMode:advisor.generationMode,proposalCount:savedProposals.length,outcomeInformedRanking:true,
        learningSourceCount:Object.keys(outcomeAssociations).length,orchestrationVersion:orchestration.version,
        workUnitCount:orchestration.workUnits.length,readToolCount:readTools.toolCount,allProposalsGrounded:verified.summary.allGrounded,
        parentRunId:continuationContext?.parentRunId||null,authorityEffect:"none",checkpoint
      }))
  ]);
  return json({
    ok:true,
    stage:"observe_read_tools_decompose_route_reason_verify_checkpoint_recommend",
    run:{id:runId,goal,status:"completed",generationMode:advisor.generationMode,confidence,summary,contextAvailability:advisor.contextAvailability||null,contextCompaction:advisor.contextCompaction||null,observation},
    proposals:savedProposals.map(proposal=>({...proposal,outcomeLearning:associationForProposal(proposal,outcomeAssociations)})),
    continuation:{
      enabled:true,
      checkpointVersion:checkpoint.version,
      checkpointDigest:checkpoint.digest,
      parentRunId:continuationContext?.parentRunId||null,
      freshObservationRequired:true,
      approvalsReusable:false,
      executionAuthorityInherited:false
    },
    architecture:{agentKey:"thebe",singleAgent:true,orchestrationVersion:orchestration.version,fanOut:orchestration.fanOut,session:orchestration.session},
    authority:{executionEnabled:false,humanApprovalRequired:true,prohibitedAutonomy:PROHIBITED_AUTONOMY}
  },201);
}

async function getContinuation(env,auth,runId){
  const loaded=await loadContinuation(env,auth,runId);
  if(loaded.error)return json({error:loaded.error,code:loaded.code},loaded.status);
  return json({
    ok:true,
    run:{id:loaded.bundle.run.id,goal:loaded.bundle.run.goal,status:loaded.bundle.run.status,createdAt:loaded.bundle.run.created_at},
    checkpoint:loaded.checkpoint,
    resumeContext:buildResumeContext(loaded.checkpoint),
    synthesized:loaded.synthesized,
    guarantees:{freshObservationRequired:true,approvalsReusable:false,executionAuthorityInherited:false}
  });
}

async function continueRun({request,env,ctx,coreFetch,auth,runId}){
  const loaded=await loadContinuation(env,auth,runId);
  if(loaded.error)return json({error:loaded.error,code:loaded.code},loaded.status);
  return createPlan({
    request,env,ctx,coreFetch,auth,
    goalOverride:loaded.bundle.run.goal,
    continuationFrom:loaded.checkpoint
  });
}

async function listRuns(env,auth){
  const runs=await env.DB.prepare(`SELECT id,goal,status,generation_mode,confidence,summary,created_at
    FROM agentic_runs WHERE tenant_id=? ORDER BY created_at DESC LIMIT 20`).bind(auth.tenant_id).all();
  const proposals=await env.DB.prepare(`SELECT id,run_id,ordinal,title,reason,priority,risk,authority,execution_policy,source_refs_json,status,decision_at,created_at
    FROM agentic_proposals WHERE tenant_id=? ORDER BY created_at DESC,ordinal LIMIT 100`).bind(auth.tenant_id).all();
  return json({items:runs.results||[],proposals:(proposals.results||[]).map(row=>({...row,sourceRefs:parseJsonArray(row.source_refs_json),source_refs_json:undefined})),authority:{executionEnabled:false,prohibitedAutonomy:PROHIBITED_AUTONOMY}});
}

async function decideProposal({env,auth,proposalId,decision}){
  const proposal=await env.DB.prepare(`SELECT id,run_id,status FROM agentic_proposals WHERE id=? AND tenant_id=? LIMIT 1`).bind(proposalId,auth.tenant_id).first();
  if(!proposal)return json({error:"agentic_proposal_not_found"},404);
  if(proposal.status!=="pending")return json({error:"agentic_proposal_already_decided",status:proposal.status},409);
  if(decision==="approved"&&!roleAllowed(auth,"owner"))return json({error:"owner_approval_required"},403);
  if(decision==="rejected"&&!roleAllowed(auth,"owner","manager"))return json({error:"forbidden"},403);
  const eventType=decision==="approved"?"PROPOSAL_APPROVED":"PROPOSAL_REJECTED";
  const results=await env.DB.batch([
    env.DB.prepare(`UPDATE agentic_proposals SET status=?,decided_by_user_id=?,decision_at=CURRENT_TIMESTAMP
      WHERE id=? AND tenant_id=? AND status='pending'`).bind(decision,auth.user_id,proposalId,auth.tenant_id),
    env.DB.prepare(`INSERT INTO agentic_events(id,tenant_id,run_id,proposal_id,event_type,actor_user_id,detail_json)
      SELECT ?,?,?,?,?,?,? WHERE changes()=1`).bind(id(),auth.tenant_id,proposal.run_id,proposalId,eventType,auth.user_id,JSON.stringify({executionEnabled:false}))
  ]);
  const changed=Number(results?.[0]?.meta?.changes??results?.[0]?.changes??0);
  if(changed!==1){
    const current=await env.DB.prepare(`SELECT status FROM agentic_proposals WHERE id=? AND tenant_id=? LIMIT 1`).bind(proposalId,auth.tenant_id).first();
    if(!current)return json({error:"agentic_proposal_not_found"},404);
    return json({error:"agentic_proposal_already_decided",status:current.status},409);
  }
  return json({ok:true,id:proposalId,status:decision,execution:{performed:false,enabled:false,reason:"Stage 1 records governance decisions only."}});
}

async function listOutcomes(env,auth){
  const rows=await env.DB.prepare(`SELECT o.id,o.run_id,o.proposal_id,o.outcome_status,o.metric_key,o.baseline_json,o.observed_json,o.note,o.created_at,
    p.title proposal_title,p.status proposal_status
    FROM agentic_outcomes o JOIN agentic_proposals p ON p.id=o.proposal_id AND p.tenant_id=o.tenant_id
    WHERE o.tenant_id=? ORDER BY o.created_at DESC LIMIT 100`).bind(auth.tenant_id).all();
  return json({items:(rows.results||[]).map(row=>({...row,baseline:JSON.parse(row.baseline_json||"{}"),observed:JSON.parse(row.observed_json||"{}"),baseline_json:undefined,observed_json:undefined})),executionEnabled:false});
}

async function recordOutcome({request,env,auth,proposalId}){
  if(!roleAllowed(auth,"owner","manager"))return json({error:"forbidden"},403);
  const proposal=await env.DB.prepare(`SELECT id,run_id,status FROM agentic_proposals WHERE id=? AND tenant_id=? LIMIT 1`).bind(proposalId,auth.tenant_id).first();
  if(!proposal)return json({error:"agentic_proposal_not_found"},404);
  if(proposal.status==="pending")return json({error:"proposal_decision_required_before_outcome"},409);
  let body;try{body=await readJson(request)}catch(error){return json({error:error.message},requestBodyErrorStatus(error))}
  const outcomeStatus=String(body?.outcomeStatus||"");
  const allowed=new Set(["observed","improved","unchanged","worsened","resolved","not_applicable"]);
  if(!allowed.has(outcomeStatus))return json({error:"invalid_outcome_status"},400);
  const metricKey=text(body?.metricKey||"",120)||null;
  const note=text(body?.note||"",1000);
  const baseline=body?.baseline&&typeof body.baseline==="object"&&!Array.isArray(body.baseline)?body.baseline:{};
  const observed=body?.observed&&typeof body.observed==="object"&&!Array.isArray(body.observed)?body.observed:{};
  const outcomeId=id();
  await env.DB.prepare(`INSERT INTO agentic_outcomes(id,tenant_id,run_id,proposal_id,recorded_by_user_id,outcome_status,metric_key,baseline_json,observed_json,note)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(outcomeId,auth.tenant_id,proposal.run_id,proposalId,auth.user_id,outcomeStatus,metricKey,JSON.stringify(baseline),JSON.stringify(observed),note).run();
  return json({ok:true,id:outcomeId,proposalId,runId:proposal.run_id,outcomeStatus,measurementOnly:true,execution:{performed:false,enabled:false}},201);
}

export async function handleAgenticRequest({request,logicalPath,env,ctx,coreFetch}){
  const path=String(logicalPath||new URL(request.url).pathname);
  if(path===PRODUCTION_PDF_PATH){
    return handleProductionDraftPdf({request,env,authenticate});
  }
  if(path==="/api/ai/general"){
    const auth=env?.THEBE_GENERAL_AI_ENABLED==="true"?await authenticate(request,env):null;
    return handleGeneralAiRoute({request,path,env,auth,readCurrentAuth:()=>authenticate(request,env)});
  }
  if(!path.startsWith("/api/agentic"))return null;
  const auth=await authenticate(request,env);
  if(!auth)return json({error:"unauthenticated"},401);
  if(!roleAllowed(auth,"owner","manager","reviewer"))return json({error:"forbidden"},403);
  if(request.method!=="GET"){
    if(!originAllowed(request,env))return json({error:"origin_failed"},403);
    if(!csrfAllowed(request,auth))return json({error:"csrf_failed"},403);
  }
  if(request.method==="POST"&&(path==="/api/agentic/plan"||/^\/api\/agentic\/runs\/[^/]+\/continue$/.test(path))){
    const runtime=evaluateReadRuntime("compliance_action_plan.prepare",{env,auth});
    if(runtime.allowed!==true)return json({error:runtime.code},403);
  }
  if(path==="/api/agentic/status"&&request.method==="GET")return json({
    enabled:true,
    stage:"observe_decompose_route_reason_verify_checkpoint_recommend_measure",
    executionEnabled:false,
    approvalRecordsEnabled:true,
    continuation:{enabled:true,durableEventCheckpoint:true,freshObservationRequired:true,approvalsReusable:false,executionAuthorityInherited:false},
    readTools:{enabled:true,readOnly:true,mutationAllowed:false,policyBound:true,roleScoped:true},
    outcomeLearning:{enabled:true,type:"non_causal_association",minimumEvidencePerSource:3,priorityClassOverride:false,riskAuthorityEffect:false,executionAuthorityEffect:false},
    prohibitedAutonomy:PROHIBITED_AUTONOMY,
    principles:["grounded_workspace_observation","least_authority","human_approval","no_hidden_execution","auditable_decisions"]
  });
  if(path==="/api/agentic/runs"&&request.method==="GET")return listRuns(env,auth);
  if(path==="/api/agentic/outcomes"&&request.method==="GET")return listOutcomes(env,auth);
  if(path==="/api/agentic/plan"&&request.method==="POST")return createPlan({request,env,ctx,coreFetch,auth});
  const readToolMatch=path.match(/^\/api\/agentic\/tools\/read\/([^/]+)$/);
  if(readToolMatch&&request.method==="GET"){
    const result=await executeAgentReadTool(decodeURIComponent(readToolMatch[1]),{env,auth});
    return json(result,result.allowed===true?200:result.error==="unsupported_read_tool"?404:403);
  }
  const continuationMatch=path.match(/^\/api\/agentic\/runs\/([^/]+)\/continuation$/);
  if(continuationMatch&&request.method==="GET")return getContinuation(env,auth,continuationMatch[1]);
  const continueMatch=path.match(/^\/api\/agentic\/runs\/([^/]+)\/continue$/);
  if(continueMatch&&request.method==="POST")return continueRun({request,env,ctx,coreFetch,auth,runId:continueMatch[1]});
  const outcomeMatch=path.match(/^\/api\/agentic\/proposals\/([^/]+)\/outcome$/);
  if(outcomeMatch&&request.method==="POST")return recordOutcome({request,env,auth,proposalId:outcomeMatch[1]});
  const decisionMatch=path.match(/^\/api\/agentic\/proposals\/([^/]+)\/(approve|reject)$/);
  if(decisionMatch&&request.method==="POST")return decideProposal({env,auth,proposalId:decisionMatch[1],decision:decisionMatch[2]==="approve"?"approved":"rejected"});
  return json({error:"not_found"},404);
}

export const __agenticFoundationTest=Object.freeze({
  classifyProposal,
  normalizeProposals,
  workspaceObservationFromContext,
  deterministicSimulation,
  deterministicFallback,
  originAllowed,
  csrfAllowed,
  prohibitedAutonomy:PROHIBITED_AUTONOMY
});
