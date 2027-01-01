import {readGeneralAiJsonBody} from "./general-ai-request-body.js";
import {answerGeneralQuestion} from "./general-ai-research-orchestrator.js";
import {planGeneralAiRequest} from "./general-ai-research-policy.js";
import {createGeneralAiModelProvider,createWorkersAiGeneralModelProvider,createOpenAiResearchProvider,generalAiModelReady,generalAiResearchProviderReady} from "./general-ai-model-provider.js";
import {createGeneralAiSearchProvider} from "./general-ai-search-provider.js";
import {reserveAiBudget} from "./ai-budget-reservation.js";
import {requiresGeneralAiSharedBudget,generalAiBudgetProfileReady,generalAiLunaSettlementReady,GENERAL_AI_LUNA_MODEL,reserveGeneralAiSharedBudget,settleGeneralAiSharedBudget} from "./general-ai-shared-budget.js";
import {recordAiUsage} from "./ai-usage-journal.js";
import {validateAiDocumentModel} from "../../shared/ai-document-model.js";
import {prepareProductionDocumentAuthoring,prepareCompatibleStagingDocumentAuthoring} from "./ai-export-production-draft-source.js";
import {compatibleStagingPdfRequested} from "./ai-export-compatible-staging-context.js";
import {createStagingDocumentSource,stagingDraftsEnabled} from "./ai-export-staging-draft-source.js";

export const generalAiResultStatus=result=>result?.ok?200:result?.error==="authorization_required"||result?.error==="action_request_not_supported"?403:result?.error==="research_sources_unavailable"||result?.error==="model_unavailable"||result?.error==="document_generation_failed"?503:400;
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
/**
 * Disabled by default. Authentication and CSRF validation are supplied by the
 * existing application boundary; this handler additionally checks their proofs.
 * Never trusts tenant identifiers from request JSON.
 */
export async function handleGeneralAiRoute({request,path,env,auth,readCurrentAuth}={}){
  if(path!=="/api/ai/general")return null;
  if(request.method!=="POST")return reply({error:"method_not_allowed"},405);
  if(env?.THEBE_GENERAL_AI_ENABLED!=="true")return reply({error:"feature_disabled"},404);
  if(!auth?.user_id||!auth?.tenant_id)return reply({error:"unauthenticated"},401);
  const origin=request.headers.get("origin");
  const expected=String(env?.PUBLIC_ORIGIN||env?.PUBLIC_APP_URL||"");
  let allowedOrigin="";
  try{allowedOrigin=new URL(expected).origin}catch{}
  if(!origin||!allowedOrigin||origin!==allowedOrigin)return reply({error:"origin_failed"},403);
  if(!auth.csrf_token||request.headers.get("x-csrf-token")!==auth.csrf_token)return reply({error:"csrf_failed"},403);
  const parsed=await readGeneralAiJsonBody(request,16000);
  if(!parsed.ok)return reply({error:parsed.error},parsed.status);
  const body=parsed.value;
  if(typeof body?.question!=="string")return reply({error:"invalid_question"},400);
  if(body.documentMode!==undefined&&typeof body.documentMode!=="boolean")return reply({error:"invalid_document_mode"},400);
  const documentMode=body.documentMode===true;
  if(documentMode&&env?.THEBE_GENERAL_AI_DOCUMENTS_ENABLED!=="true")return reply({error:"documents_disabled"},404);
  // A current-information question must not spend provider quota when live search is unavailable.
  const researchProvider=generalAiResearchProviderReady(env);
  const useWorkersAi=env.THEBE_GENERAL_AI_MODEL_PROVIDER==="workers-ai";
  const researchEnabled=researchProvider!==null;
  const planned=planGeneralAiRequest(body.question,{researchEnabled,documentMode});
  if(!planned.ok)return reply({error:planned.error},400);
  // Private financial, customer, employee and operational data stays on separately
  // authorized workspace endpoints. Document mode only permits identity placeholders.
  if(planned.businessAuthorizationRequired)return reply({error:"use_authorized_workspace_ai"},403);
  if(planned.approvalRequired)return reply({error:"action_request_not_supported"},403);
  if(planned.researchRequested&&!researchEnabled)return reply({error:"research_sources_unavailable",notice:"Live research is not configured."},503);
  // Production documents are bounded to exactly one model invocation: live
  // research can invoke an additional paid provider and requires a new budget policy.
  const productionDocument=documentMode&&(env?.APP_ENV==="production"||allowedOrigin==="https://thebedesk.com");
  const compatibleStagingDocument=documentMode&&compatibleStagingPdfRequested(env);
  const boundedPdfDocument=productionDocument||compatibleStagingDocument;
  if((boundedPdfDocument||documentMode&&env.THEBE_GENERAL_AI_MODEL===GENERAL_AI_LUNA_MODEL)&&planned.researchRequested)return reply({error:"document_live_research_disabled"},403);
  let conversationHistory=[];
  let previousDocument=null, draftSource=null, previousDraft=null;
  if(boundedPdfDocument){
    const prepared=productionDocument
      ?await prepareProductionDocumentAuthoring({env,auth,readCurrentAuth,body})
      :await prepareCompatibleStagingDocumentAuthoring({env,auth,readCurrentAuth,body});
    if(!prepared.ok)return reply({error:prepared.error},prepared.status);
    draftSource=prepared.source;previousDraft=prepared.previous;previousDocument=prepared.previousDocument;
  }else if(documentMode&&stagingDraftsEnabled(env)){
    try{draftSource=createStagingDocumentSource({env,auth})}catch{return reply({error:"draft_storage_unavailable"},503)}
    if(body.previousDocument!=null)return reply({error:"persisted_draft_required"},400);
    if(body.previousDraft!=null){
      const ref=body.previousDraft;
      if(!ref||typeof ref!=="object"||Array.isArray(ref)||Object.keys(ref).sort().join(",")!=="conversationId,messageId")return reply({error:"invalid_draft_reference"},400);
      try{previousDocument=await draftSource.read(ref.conversationId,ref.messageId)}catch{return reply({error:"draft_storage_unavailable"},503)}
      if(!previousDocument)return reply({error:"draft_not_found"},404);
      previousDraft={conversationId:ref.conversationId,messageId:ref.messageId};
    }
  }else if(body.previousDraft!=null)return reply({error:"draft_storage_disabled"},404);
  if(documentMode){
    if(body.conversationHistory!==undefined){
      if(!Array.isArray(body.conversationHistory)||body.conversationHistory.length>6)return reply({error:"invalid_conversation_history"},400);
      for(const turn of body.conversationHistory){
        if(!turn||typeof turn!=="object"||!["user","assistant"].includes(turn.role)||
           typeof turn.content!=="string"||!turn.content.trim()||turn.content.length>500)
          return reply({error:"invalid_conversation_history"},400);
        conversationHistory.push({role:turn.role,content:turn.content});
      }
    }
    if(body.previousDocument!==undefined&&body.previousDocument!==null){
      const checked=validateAiDocumentModel(body.previousDocument);
      if(!checked.ok)return reply({error:"invalid_previous_document"},400);
      previousDocument=checked.value;
    }
  }
  // An independently configured Cloudflare rate-limit binding is mandatory
  // before the feature can be enabled; absent binding fails closed.
  if(typeof env?.GENERAL_AI_RATE_LIMITER?.limit!=="function")return reply({error:"rate_limit_unavailable"},503);
  try{
    const limit=await env.GENERAL_AI_RATE_LIMITER.limit({key:String(auth.tenant_id)+":"+String(auth.user_id)});
    if(limit?.success!==true)return reply({error:"rate_limit_exceeded"},429);
  }catch{return reply({error:"rate_limit_unavailable"},503)}
  const guarded=env.THEBE_AI_BUDGET_ENFORCEMENT_ENABLED==="true";
  const amount=Number(env.THEBE_AI_BUDGET_RESERVATION_MICRO_USD);
  if(guarded&&(!env.AI_BUDGET_DB?.prepare||!Number.isSafeInteger(amount)||amount<=0))
    return reply({error:"ai_budget_unavailable"},503);
  if(!generalAiModelReady(env,allowedOrigin))return reply({error:"model_unavailable"},503);
  const sharedBudget=requiresGeneralAiSharedBudget(env,allowedOrigin);
  // Preserve legacy tenant-budget denial ordering. Only the new profile must
  // also prove the additive schema before touching either budget.
  const luna=env.THEBE_GENERAL_AI_MODEL===GENERAL_AI_LUNA_MODEL;
  if(luna&&(!generalAiBudgetProfileReady(env)||!await generalAiLunaSettlementReady(env)))
    return reply({error:"ai_shared_budget_unavailable"},503);
  let model,nativeResearch,sharedUsage=null,sharedUsageEvents=0;
  const options={
    apiKey:env.OPENAI_API_KEY,model:env.THEBE_GENERAL_AI_MODEL,
    onUsage:async usage=>{
      sharedUsage=usage;sharedUsageEvents++;
      if(guarded){
        await recordAiUsage(env.AI_BUDGET_DB,String(auth.tenant_id),{
          ...usage,requestId:budgetRequestId
        });
        usageRecorded=true;
      }
    }
  };
  try{
    model=useWorkersAi?createWorkersAiGeneralModelProvider({ai:env.AI,onUsage:options.onUsage}):createGeneralAiModelProvider(options);
    if(researchEnabled&&researchProvider==="openai")nativeResearch=createOpenAiResearchProvider(options);
  }catch{return reply({error:"model_unavailable"},503)}
  let budgetRequestId="",usageRecorded=false;
  if(guarded){
    const period=new Date().toISOString().slice(0,7);
    budgetRequestId=crypto.randomUUID();
    try{
      await reserveAiBudget(env.AI_BUDGET_DB,{
        tenantId:String(auth.tenant_id),period,requestId:budgetRequestId,amountMicroUsd:amount
      });
    }catch{return reply({error:"ai_budget_denied"},429)}
  }

  if(sharedBudget&&!luna&&!generalAiBudgetProfileReady(env))return reply({error:"ai_shared_budget_unavailable"},503);
  const sharedRequestId=sharedBudget?crypto.randomUUID():null;
  const sharedKind=planned.researchRequested?"research":"chat";
  if(sharedBudget){
    try{
      await reserveGeneralAiSharedBudget(env.DB,{
        requestId:sharedRequestId,kind:sharedKind,model:env.THEBE_GENERAL_AI_MODEL
      });
    }catch{return reply({error:"ai_shared_budget_denied",notice:"The shared monthly AI budget is unavailable or exhausted."},429)}
  }
  const search=researchEnabled&&researchProvider==="brave"?createGeneralAiSearchProvider({apiKey:env.BRAVE_SEARCH_API_KEY}):undefined;
  try{
    if(draftSource?.isActive&&!await draftSource.isActive())return reply({error:"document_access_revoked"},403);
    const result=await answerGeneralQuestion({question:body.question,model,search,nativeResearch,researchEnabled,authorized:false,documentMode,conversationHistory,previousDocument});
    if(guarded&&result.ok&&!usageRecorded)return reply({error:"ai_usage_unconfirmed"},503);
    if(sharedBudget&&result.ok&&sharedUsageEvents===1){
      // A settlement error never releases quota or retries a paid provider call.
      // The full reservation remains held if the migration/usage is unavailable.
      try{await settleGeneralAiSharedBudget(env.DB,{requestId:sharedRequestId,kind:sharedKind,usage:sharedUsage})}catch{}
    }
    if(draftSource?.isActive&&!await draftSource.isActive())return reply({error:"document_access_revoked"},403);
    if(draftSource&&result.ok){
      try{
        const draftRef=await draftSource.save(result.document,previousDraft);
        return reply({...result,draftRef},200);
      }catch(error){
        if(boundedPdfDocument){
          if(error?.message==="document_access_revoked")return reply({error:"document_access_revoked"},403);
          if(error?.message==="pdf_unicode_font_required")return reply({error:"pdf_unicode_font_required",notice:"The current PDF font cannot render part of this document. No draft was saved."},422);
          if(["pdf_text_limit","pdf_page_limit","pdf_size_limit"].includes(error?.message))return reply({error:"pdf_document_limit",notice:"The document exceeds the PDF rendering limit. No draft was saved."},422);
        }
        return reply({error:"draft_storage_unavailable"},503);
      }
    }
    return reply(result,generalAiResultStatus(result));
  }catch{return reply({error:"ai_provider_unavailable"},503)}
}
