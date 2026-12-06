import {AGENT_ACTION_CATALOG,THEBE_AGENTS} from "./agent-policy.js";
import {evaluateAgentRuntimeGuard} from "./agent-runtime-guard.js";
import {executeAgentReadTool} from "./agent-read-tools.js";
import {prepareFinanceReconciliationForPrincipal} from "./agentic-finance-reconciliation.js";
import {buildBusinessContext,buildDailyBusinessBrief,businessBriefText,complianceContext} from "./business-context.js";
import {loadThebeLanguagePreference,deterministicLanguagePolicy,deterministicLanguageNotice} from "./thebe-language.js";

const MAX_BODY_BYTES=4096;
const WHATSAPP_READ_ACTIONS=Object.freeze({
  cash_position:Object.freeze({actionKey:"financial_position.read",label:"Recorded cash position"}),
  finance_inflows_today:Object.freeze({actionKey:"finance_daily_inflows.read",label:"Recorded positive inflows today"}),
  finance_data_quality:Object.freeze({actionKey:"finance_data_quality.read",label:"Finance data quality"}),
  receivables:Object.freeze({actionKey:"receivables_summary.read",label:"Customer receivables"}),
  receivable_customer:Object.freeze({actionKey:"receivables_customer.read",label:"Customer receivable balance"})
});

const ACTION_KEY_BY_PURPOSE=Object.freeze({
  owner_daily_brief:Object.freeze({agentKey:"thebe",capability:"core",actionKey:"management_brief.prepare",label:"Owner daily brief"}),
  finance_exception:Object.freeze({agentKey:"thebe",capability:"finance",actionKey:"finance_brief.prepare",label:"Finance reconciliation follow-up"}),
  compliance_followup:Object.freeze({agentKey:"thebe",capability:"compliance",actionKey:"compliance_action_plan.prepare",label:"Compliance follow-up"}),
  operations_update:Object.freeze({agentKey:"thebe",capability:"operations",actionKey:"daily_operations_brief.prepare",label:"Operations update"})
});
const ALLOWED_BODY_KEYS=new Set(["purpose"]);

const text=(value,max=1200)=>String(value??"").replace(/[\u0000-\u001f\u007f]/g," ").replace(/\s+/g," ").trim().slice(0,max);
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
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

async function sha256Hex(value){
  const bytes=new TextEncoder().encode(String(value??""));
  const hash=await crypto.subtle.digest("SHA-256",bytes);
  return [...new Uint8Array(hash)].map(byte=>byte.toString(16).padStart(2,"0")).join("");
}

async function authenticate(request,env){
  const raw=cookie(request,"__Host-bw_session")||cookie(request,"bw_session");
  const secret=String(env?.SESSION_SECRET||"");
  if(!raw||!secret||!env?.DB)return null;
  const tokenHash=await hmacHex(secret,raw);
  return await env.DB.prepare(`SELECT s.user_id,s.tenant_id,s.csrf_token,m.role
    FROM sessions s
    JOIN users u ON u.id=s.user_id
    JOIN memberships m ON m.user_id=s.user_id AND m.tenant_id=s.tenant_id AND m.status='active'
    WHERE s.token_hash=? AND s.session_generation=u.session_generation AND s.expires_at>CURRENT_TIMESTAMP
    LIMIT 1`).bind(tokenHash).first();
}

function roleAllowed(auth,...roles){return roles.includes(String(auth?.role||"").toLowerCase())}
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

function gaboroneDate(now=new Date()){
  return new Date(now.getTime()+2*60*60*1000).toISOString().slice(0,10);
}
function pula(minor){
  const n=Number(minor||0);
  return `P${(Number.isFinite(n)?n:0)/100}`.replace(/(\.\d\d)\d+$/,"$1").replace(/\.0+$/,"");
}
function safeJson(value,fallback={}){try{return JSON.parse(String(value||"{}"))}catch{return fallback}}

function languageEnvelope(body,preference={},setswanaLead="Dintlha tse di rekotilweng"){
  const policy=deterministicLanguagePolicy(preference);
  if(policy.render==="setswana")return [`Thebe · ${setswanaLead}`,String(body||""),"Mareo a tekheniki a ka nna ka English go sireletsa bokao."].filter(Boolean).join("\n");
  const notice=deterministicLanguageNotice(preference);
  return [notice,String(body||"")].filter(Boolean).join("\n");
}

function buildReadReply(readKey,result,preference={}){
  const data=result?.data||{},setswana=deterministicLanguagePolicy(preference).render==="setswana";
  let body="";
  if(readKey==="cash_position"){
    const cashAvailable=data.cashPositionAvailable!==false&&data.cashPositionMinor!=null;
    body=setswana?[
      cashAvailable?`Thebe · madi a a rekotilweng: ${pula(data.cashPositionMinor)} mo di-account di le ${Number(data.activeAccountCount||0)}.`:"Thebe · cash position ga e ise e netefadiwe: ga go na active Finance Core account e e rekotilweng. Seno ga se re cash ke zero.",
      `Reconciliation: diphapang di le ${Number(data.reconciliationExceptionCount||0)}, exposure ${pula(data.reconciliationExceptionExposureMinor)}.`,
      "Seno ke boemo jwa Finance Core ledger; ga se netefatso e e ikemetseng ya bank balance."
    ].join("\n"):[
      cashAvailable?`Thebe · recorded cash position: ${pula(data.cashPositionMinor)} across ${Number(data.activeAccountCount||0)} active account(s).`:"Thebe · cash position unavailable: no active Finance Core account is recorded. The balance is unknown, not zero.",
      `Reconciliation: ${Number(data.reconciliationExceptionCount||0)} exception(s), ${pula(data.reconciliationExceptionExposureMinor)} exposure.`,
      "This is the Finance Core ledger position, not independent bank-balance verification."
    ].join("\n");
  }else if(readKey==="finance_inflows_today"){
    body=setswana?[
      `Thebe · madi a a tseneng a a rekotilweng ka ${data.businessDate||"gompieno"}: ${pula(data.positiveInflowMinor)} mo transaction di le ${Number(data.positiveInflowCount||0)}.`,
      `Customer collections tse di golaganeng le invoice: ${pula(data.customerCollectionMinor)} mo transaction di le ${Number(data.customerCollectionTransactionCount||0)}.`,
      `Madi a a tseneng a a sa tlhaolwang: ${pula(data.unclassifiedPositiveInflowMinor)}. Ke allocations tsa invoice fela tse di tsewang e le customer collections.`
    ].join("\n"):[
      `Thebe · recorded positive inflows for ${data.businessDate||"today"}: ${pula(data.positiveInflowMinor)} across ${Number(data.positiveInflowCount||0)} transaction(s).`,
      `Invoice-linked customer collections: ${pula(data.customerCollectionMinor)} across ${Number(data.customerCollectionTransactionCount||0)} transaction(s).`,
      `Unclassified positive inflows: ${pula(data.unclassifiedPositiveInflowMinor)}. Only explicit invoice allocations are treated as customer collections.`
    ].join("\n");
  }else if(readKey==="finance_data_quality"){
    body=setswana?[
      `Thebe · boleng jwa finance data: import batch di le ${Number(data.completedImportBatchCount||0)} di fedile, ${Number(data.failedImportBatchCount||0)} di paletswe.`,
      `Ledger: transaction di le ${Number(data.transactionCount||0)}, source fingerprint tse di tlhaelang di le ${Number(data.missingSourceFingerprintCount||0)}.`,
      `Reconciliation: run di le ${Number(data.reconciledRunCount||0)} di reconciled, diphapang di le ${Number(data.reconciliationExceptionCount||0)}.`
    ].join("\n"):[
      `Thebe · finance data quality: ${Number(data.completedImportBatchCount||0)} completed import batch(es), ${Number(data.failedImportBatchCount||0)} failed.`,
      `Ledger: ${Number(data.transactionCount||0)} transaction(s), ${Number(data.missingSourceFingerprintCount||0)} missing source fingerprint(s).`,
      `Reconciliation: ${Number(data.reconciledRunCount||0)} reconciled run(s), ${Number(data.reconciliationExceptionCount||0)} exception(s).`
    ].join("\n");
  }else if(readKey==="receivable_customer"){
    if(data.state==="not_found")body=setswana?"Thebe · ga go na customer yo o active yo leina kgotsa customer code e tshwanang sentle. Thebe ga e kitla e fopholetsa identity.":"Thebe · no active customer exactly matching that name or customer code is recorded. I will not guess a customer identity.";
    else if(data.state==="ambiguous")body=setswana?"Thebe · customer reference eo e tsamaisana le bareki ba feta a le mongwe. Dirisa customer code e e nepagetseng kgotsa full customer name e e unique.":"Thebe · that customer reference matches more than one active customer. Use the exact customer code or a unique full customer name.";
    else if(data.state!=="resolved")body=setswana?"Thebe · full customer name kgotsa customer code e e nepagetseng e a tlhokega.":"Thebe · a valid exact customer name or customer code is required for this balance check.";
    else{
      const customer=data.customer||{},lines=setswana?[
        `Thebe · ${text(customer.customerName,100)||"Customer"}: ${pula(data.outstandingMinor)} e santse e le outstanding mo di-invoice di le ${Number(data.outstandingInvoiceCount||0)}.`,
        `E e fetileng nako: ${pula(data.overdueMinor)} mo di-invoice di le ${Number(data.overdueInvoiceCount||0)}.`
      ]:[
        `Thebe · ${text(customer.customerName,100)||"Customer"}: ${pula(data.outstandingMinor)} outstanding across ${Number(data.outstandingInvoiceCount||0)} invoice(s).`,
        `Overdue: ${pula(data.overdueMinor)} across ${Number(data.overdueInvoiceCount||0)} invoice(s).`
      ];
      if(data.earliestDueOn)lines.push(setswana?`Due date ya ntlha e e butseng: ${data.earliestDueOn}.`:`Earliest open due date: ${data.earliestDueOn}.`);
      lines.push(setswana?"Balance eno e tswa mo di-invoice tse di issued go ntshitswe explicit allocations tsa Finance Core transactions. Thebe e dirisa exact customer matching fela.":"This balance is derived from issued invoices less explicit allocations of recorded Finance Core transactions. Thebe uses exact customer matching only.");
      body=lines.join("\n");
    }
  }else if(readKey==="receivables"){
    const customers=Array.isArray(data.customers)?data.customers.slice(0,3):[];
    const lines=setswana?[
      `Thebe · dikoloto tsa bareki: ${pula(data.outstandingMinor)} outstanding mo di-invoice di le ${Number(data.outstandingInvoiceCount||0)}.`,
      `Tse di fetileng nako: ${pula(data.overdueMinor)} mo di-invoice di le ${Number(data.overdueInvoiceCount||0)} le bareki ba le ${Number(data.overdueCustomerCount||0)}.`
    ]:[
      `Thebe · customer receivables: ${pula(data.outstandingMinor)} outstanding across ${Number(data.outstandingInvoiceCount||0)} invoice(s).`,
      `Overdue: ${pula(data.overdueMinor)} across ${Number(data.overdueInvoiceCount||0)} invoice(s) and ${Number(data.overdueCustomerCount||0)} customer(s).`
    ];
    if(customers.length)lines.push((setswana?"Balances tse dikgolo tse di rekotilweng: ":"Largest recorded balances: ")+customers.map(item=>`${text(item.customerName,80)||"Customer"} ${pula(item.outstandingMinor)}`).join("; ")+".");
    else lines.push(setswana?"Ga go na outstanding issued invoices mo authoritative receivables ledger.":"No outstanding issued invoices are recorded in the authoritative receivables ledger.");
    lines.push(setswana?"Balances di tswa mo di-invoice tse di issued go ntshitswe explicit allocations tsa Finance Core transactions.":"Balances are derived from issued invoices less explicit allocations of recorded Finance Core transactions.");
    body=lines.join("\n");
  }else throw new Error("unsupported_whatsapp_read");
  const notice=deterministicLanguageNotice(preference);
  return [notice,body].filter(Boolean).join("\n").slice(0,3900);
}

export async function prepareWhatsAppReadForPrincipal({env,auth,readKey,readParams=null,idempotencyKey,source="whatsapp_inbound",sourceContext=null}){
  const key=text(readKey,80),spec=WHATSAPP_READ_ACTIONS[key];
  if(!spec)return {status:400,body:{error:"unsupported_whatsapp_read",supported:Object.keys(WHATSAPP_READ_ACTIONS)}};
  const definition=AGENT_ACTION_CATALOG[spec.actionKey],role=String(auth?.role||"").toLowerCase();
  if(!definition||definition.level!==1)return {status:503,body:{error:"whatsapp_read_policy_unavailable"}};
  if(!auth?.tenant_id||!auth?.user_id||!THEBE_AGENTS.thebe.allowedRoles.includes(role)||!definition.roles.includes(role))return {status:403,body:{error:"role_forbidden"}};

  const runtimeDecision=evaluateAgentRuntimeGuard({
    agentKey:"thebe",actionKey:spec.actionKey,actorRole:role,tenantScoped:true,
    tenantId:String(auth.tenant_id),actorTenantId:String(auth.tenant_id),targetTenantId:String(auth.tenant_id),
    agentStatus:String(env?.AGENT_RUNTIME_ENABLED||"1")==="0"?"disabled":"enabled",
    killSwitchActive:["1","true","on"].includes(String(env?.AGENT_RUNTIME_KILL_SWITCH||"").trim().toLowerCase()),
    budgetStatus:String(env?.AGENT_RUNTIME_BUDGET_STATUS||"within_limit"),
    mode:"shadow",globalExecutionEnabled:false,phase:"phase1"
  });
  if(runtimeDecision.allowed!==true||runtimeDecision.executionAllowed!==false){
    return {status:409,body:{error:"whatsapp_read_runtime_guard_denied",decision:{code:runtimeDecision.code,guardVersion:runtimeDecision.guardVersion}}};
  }

  const idem=text(idempotencyKey,200),providerMessageId=text(sourceContext?.providerMessageId,200);
  if(idem.length<8)return {status:400,body:{error:"idempotency_key_required"}};
  if(source==="whatsapp_inbound"&&!providerMessageId)return {status:400,body:{error:"whatsapp_inbound_source_invalid"}};
  const params=readParams&&typeof readParams==="object"?{customerQuery:text(readParams.customerQuery,160)}:{};
  const requestHash=await sha256Hex(JSON.stringify({readKey:key,actionKey:spec.actionKey,params,source,providerMessageId,userId:String(auth.user_id)}));
  const existing=await replayIntent(env,auth.tenant_id,idem);
  if(existing){
    if(String(existing.action_key)!==spec.actionKey||String(existing.payload_hash)!==requestHash)return {status:409,body:{error:"idempotency_key_conflict"}};
    return {status:200,body:{ok:true,replayed:true,readKey:key,intent:publicIntent(existing),messagePreview:String(existing.summary||""),snapshot:parseObservation(existing.observation_json),policy:{readOnly:true,runtimeGuard:true},execution:{performed:false,financeMutation:false,customerMessage:false},delivery:{replyToInbound:true,recipientLocked:true}}};
  }

  const [result,languagePreference]=await Promise.all([executeAgentReadTool(spec.actionKey,{env,auth,params}),loadThebeLanguagePreference(env,auth.tenant_id)]);
  if(result?.allowed!==true||result?.available!==true)return {status:409,body:{error:"whatsapp_read_tool_denied",decisionCode:result?.decisionCode||result?.error||"read_unavailable"}};
  const messagePreview=buildReadReply(key,result,languagePreference),runId=id(),intentId=id(),authority=runtimeDecision.authority;
  if(authority?.allowed!==true||authority.executionAllowed!==false)return {status:409,body:{error:"whatsapp_read_authority_denied",decision:authority}};

  const observation={kind:"whatsapp_finance_read",readKey:key,actionKey:spec.actionKey,tool:result,channel:"whatsapp_inbound",inbound:{providerMessageId,receivedAt:text(sourceContext?.receivedAt,80)||null}};
  try{
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO agentic_runs(id,tenant_id,requested_by_user_id,goal,status,generation_mode,confidence,observation_json,summary)
        VALUES(?,?,?,?, 'completed','deterministic_fallback','high',?,?)`).bind(runId,auth.tenant_id,auth.user_id,`Answer inbound ${spec.label} using governed read-only Thebe data.`,JSON.stringify(observation),messagePreview),
      env.DB.prepare(`INSERT INTO agent_action_intents(id,tenant_id,run_id,proposal_id,agent_key,action_key,requested_by_user_id,delegation_id,mode,decision,decision_code,
        required_autonomy_level,amount_minor,payload_hash,idempotency_key,status)
        VALUES(?,?,?,NULL,'thebe',?,?,NULL,'shadow',?,?,?,0,?,?,'evaluated')`).bind(intentId,auth.tenant_id,runId,spec.actionKey,auth.user_id,authority.decision,authority.code,authority.requiredAutonomyLevel,requestHash,idem),
      env.DB.prepare(`INSERT INTO agentic_events(id,tenant_id,run_id,proposal_id,event_type,actor_user_id,detail_json)
        VALUES(?,?,?,NULL,'PLAN_GENERATED',?,?)`).bind(id(),auth.tenant_id,runId,auth.user_id,JSON.stringify({channel:"whatsapp_inbound",readKey:key,actionKey:spec.actionKey,providerMessageId,readOnly:true,runtimeGuardVersion:runtimeDecision.guardVersion,recipientLocked:true}))
    ]);
  }catch{
    const replay=await replayIntent(env,auth.tenant_id,idem);
    if(replay&&String(replay.action_key)===spec.actionKey&&String(replay.payload_hash)===requestHash){
      return {status:200,body:{ok:true,replayed:true,readKey:key,intent:publicIntent(replay),messagePreview:String(replay.summary||""),snapshot:parseObservation(replay.observation_json),policy:{readOnly:true,runtimeGuard:true},execution:{performed:false,financeMutation:false,customerMessage:false},delivery:{replyToInbound:true,recipientLocked:true}}};
    }
    return {status:500,body:{error:"whatsapp_read_prepare_failed"}};
  }

  return {status:201,body:{ok:true,replayed:false,readKey:key,intent:{id:intentId,runId,agentKey:"thebe",actionKey:spec.actionKey,status:"evaluated"},messagePreview,snapshot:observation,policy:{readOnly:true,runtimeGuard:true,sourceRef:result.sourceRef},execution:{performed:false,financeMutation:false,customerMessage:false},delivery:{replyToInbound:true,recipientLocked:true}}};
}

export async function prepareWhatsAppReconciliationForPrincipal({env,auth,payload,idempotencyKey,sourceContext=null}){
  const definition=AGENT_ACTION_CATALOG["finance_reconciliation.prepare"],role=String(auth?.role||"").toLowerCase();
  if(!definition||definition.level!==2||definition.humanReviewRequired!==true)return {status:503,body:{error:"whatsapp_reconciliation_policy_unavailable"}};
  if(!auth?.tenant_id||!auth?.user_id||!definition.roles.includes(role))return {status:403,body:{error:"role_forbidden"}};
  const providerMessageId=text(sourceContext?.providerMessageId,200),idem=text(idempotencyKey,200);
  if(!providerMessageId)return {status:400,body:{error:"whatsapp_inbound_source_invalid"}};
  if(idem.length<8)return {status:400,body:{error:"idempotency_key_required"}};

  const requestPayload={
    accountId:text(payload?.accountId,64),
    statementFrom:text(payload?.statementFrom,10),
    statementTo:text(payload?.statementTo,10),
    openingBalanceMinor:payload?.openingBalanceMinor,
    closingBalanceMinor:payload?.closingBalanceMinor
  };
  const requestHash=await sha256Hex(JSON.stringify({actionKey:"finance_reconciliation.prepare",providerMessageId,userId:String(auth.user_id),requestPayload}));
  const existing=await replayIntent(env,auth.tenant_id,idem);
  if(existing){
    if(String(existing.action_key)!=="finance_reconciliation.prepare"||String(existing.payload_hash)!==requestHash)return {status:409,body:{error:"idempotency_key_conflict"}};
    return {status:200,body:{ok:true,replayed:true,messagePreview:String(existing.summary||""),snapshot:parseObservation(existing.observation_json),policy:{prepareOnly:true,humanReviewRequired:true,runtimeGuard:true},execution:{performed:false,financeWrite:false,customerMessage:false},delivery:{replyToInbound:true,recipientLocked:true}}};
  }

  const runtimeDecision=evaluateAgentRuntimeGuard({
    agentKey:"thebe",actionKey:"finance_reconciliation.prepare",actorRole:role,tenantScoped:true,
    tenantId:String(auth.tenant_id),actorTenantId:String(auth.tenant_id),targetTenantId:String(auth.tenant_id),
    agentStatus:String(env?.AGENT_RUNTIME_ENABLED||"1")==="0"?"disabled":"enabled",
    killSwitchActive:["1","true","on"].includes(String(env?.AGENT_RUNTIME_KILL_SWITCH||"").trim().toLowerCase()),
    budgetStatus:String(env?.AGENT_RUNTIME_BUDGET_STATUS||"within_limit"),
    mode:"shadow",globalExecutionEnabled:false,phase:"phase1"
  });
  if(runtimeDecision.allowed!==true||runtimeDecision.executionAllowed!==false)return {status:409,body:{error:"whatsapp_reconciliation_runtime_guard_denied",decision:{code:runtimeDecision.code,guardVersion:runtimeDecision.guardVersion}}};
  const authority=runtimeDecision.authority;
  if(authority?.allowed!==true||authority.executionAllowed!==false)return {status:409,body:{error:"whatsapp_reconciliation_authority_denied"}};

  const internalRequest=new Request("https://thebe.internal/api/agentic/finance/reconciliation/prepare",{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(requestPayload)
  });
  const response=await prepareFinanceReconciliationForPrincipal({request:internalRequest,env,auth});
  const prepared=await response.json();
  if(response.status>=400||prepared?.ok!==true)return {status:response.status,body:prepared};
  const proposal=prepared.proposal||{};
  const messagePreview=[
    `Thebe · reconciliation prepared for ${proposal.accountName||"finance account"} (${proposal.statementFrom||"?"} to ${proposal.statementTo||"?"}).`,
    `Book closing: ${pula(proposal.bookClosingMinor)} · statement closing: ${pula(proposal.statementClosingMinor)} · difference: ${pula(proposal.differenceMinor)}.`,
    `${Number(proposal.transactionCount||0)} transaction(s) checked. Nothing was recorded, posted or sent. Review and approve in Thebe Desk before recording the reconciliation.`
  ].join("\n");
  const observation={kind:"whatsapp_finance_reconciliation_prepare",channel:"whatsapp_inbound",inbound:{providerMessageId,receivedAt:text(sourceContext?.receivedAt,80)||null},proposal,verification:prepared.verification,guard:prepared.guard,approval:prepared.approval};
  const runId=id(),intentId=id();
  try{
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO agentic_runs(id,tenant_id,requested_by_user_id,goal,status,generation_mode,confidence,observation_json,summary)
        VALUES(?,?,?,?, 'completed','deterministic_fallback','high',?,?)`).bind(runId,auth.tenant_id,auth.user_id,"Prepare inbound finance reconciliation through the canonical Runtime Guard.",JSON.stringify(observation),messagePreview),
      env.DB.prepare(`INSERT INTO agent_action_intents(id,tenant_id,run_id,proposal_id,agent_key,action_key,requested_by_user_id,delegation_id,mode,decision,decision_code,
        required_autonomy_level,amount_minor,payload_hash,idempotency_key,status)
        VALUES(?,?,?,NULL,'thebe','finance_reconciliation.prepare',?,NULL,'shadow',?,?,?,0,?,?,'review_required')`).bind(intentId,auth.tenant_id,runId,auth.user_id,authority.decision,authority.code,authority.requiredAutonomyLevel,requestHash,idem),
      env.DB.prepare(`INSERT INTO agentic_events(id,tenant_id,run_id,proposal_id,event_type,actor_user_id,detail_json)
        VALUES(?,?,?,NULL,'PLAN_GENERATED',?,?)`).bind(id(),auth.tenant_id,runId,auth.user_id,JSON.stringify({channel:"whatsapp_inbound",actionKey:"finance_reconciliation.prepare",providerMessageId,prepareOnly:true,runtimeGuardVersion:runtimeDecision.guardVersion,recipientLocked:true}))
    ]);
  }catch{
    const replay=await replayIntent(env,auth.tenant_id,idem);
    if(replay&&String(replay.action_key)==="finance_reconciliation.prepare"&&String(replay.payload_hash)===requestHash){
      return {status:200,body:{ok:true,replayed:true,messagePreview:String(replay.summary||""),snapshot:parseObservation(replay.observation_json),policy:{prepareOnly:true,humanReviewRequired:true,runtimeGuard:true},execution:{performed:false,financeWrite:false,customerMessage:false},delivery:{replyToInbound:true,recipientLocked:true}}};
    }
    return {status:500,body:{error:"whatsapp_reconciliation_prepare_failed"}};
  }
  return {status:201,body:{ok:true,replayed:false,messagePreview,snapshot:observation,proposal,policy:{prepareOnly:true,humanReviewRequired:true,runtimeGuard:true},execution:{performed:false,financeWrite:false,customerMessage:false},delivery:{replyToInbound:true,recipientLocked:true}}};
}

async function ownerSnapshot(env,tenantId){
  try{
    const context=await buildBusinessContext(env,tenantId,{actorRole:"owner"});
    const brief=buildDailyBusinessBrief(context),finance=context.finance||{},reconciliation=finance.reconciliation||{},receivables=finance.receivables||{},operations=context.operations||{},compliance=context.compliance||{};
    return {
      kind:"owner_daily_brief",
      observedAt:context.observedAt,
      currency:"BWP",
      cashPositionAvailable:finance.cashPositionAvailable===true||(finance.cashPositionAvailable==null&&finance.cashPositionMinor!=null),
      cashPositionMinor:finance.cashPositionAvailable===false||finance.cashPositionMinor==null?null:Number(finance.cashPositionMinor),
      financeAccountCount:Number(finance.accountCount??(Array.isArray(finance.accounts)?finance.accounts.length:0)),
      reconciliationExceptions:Number(reconciliation.unresolvedCount||0),
      reconciliationExposureMinor:Number(reconciliation.unresolvedExposureMinor||0),
      latestReconciliationAt:reconciliation?.lastRun?.created_at||null,
      receivablesOutstandingMinor:Number(receivables.outstandingMinor||0),
      receivablesOverdueMinor:Number(receivables.overdueMinor||0),
      overdueCompliance:Number(compliance.overdueCount||0),
      complianceDue14d:Number(compliance.dueWithin14Days||0),
      pendingWorkflows:Number(operations.pendingWorkflowCount||0),
      failedWorkflows:Number(operations.failedWorkflowCount||0),
      criticalPerformanceSignals:Number(operations.criticalPerformanceSignals||0),
      brief,
      sourceRefs:Array.from(new Set([...(context.provenance?.authoritative||[]),...(context.provenance?.ownerEntered||[])]))
    };
  }catch{
    const [finance,reconciliation,compliance,workflows,performance]=await Promise.all([
      env.DB.prepare(`SELECT SUM(a.opening_balance_minor+COALESCE(t.net,0)) cash_position_minor,COUNT(a.id) account_count
        FROM finance_accounts a
        LEFT JOIN (SELECT account_id,SUM(amount_minor) net FROM finance_transactions WHERE tenant_id=? GROUP BY account_id) t ON t.account_id=a.id
        WHERE a.tenant_id=? AND a.status='active'`).bind(tenantId,tenantId).first(),
      env.DB.prepare(`SELECT COUNT(*) exception_count,COALESCE(SUM(ABS(difference_minor)),0) exposure_minor,MAX(created_at) latest_reconciliation_at
        FROM finance_reconciliation_runs WHERE tenant_id=? AND status='exception'`).bind(tenantId).first(),
      env.DB.prepare(`SELECT
        SUM(CASE WHEN status NOT IN ('completed','closed') AND due_at<CURRENT_TIMESTAMP THEN 1 ELSE 0 END) overdue_count,
        SUM(CASE WHEN status NOT IN ('completed','closed') AND due_at>=CURRENT_TIMESTAMP AND due_at<datetime('now','+14 days') THEN 1 ELSE 0 END) due_14d_count
        FROM compliance_obligations WHERE tenant_id=?`).bind(tenantId).first(),
      env.DB.prepare(`SELECT
        SUM(CASE WHEN status IN ('queued','pending','retry') THEN 1 ELSE 0 END) pending_count,
        SUM(CASE WHEN status IN ('failed','dead') THEN 1 ELSE 0 END) failed_count
        FROM workflow_jobs WHERE tenant_id=?`).bind(tenantId).first(),
      env.DB.prepare(`SELECT COUNT(*) critical_count FROM performance_insights
        WHERE tenant_id=? AND status IN ('open','acknowledged') AND severity='critical'`).bind(tenantId).first()
    ]);
    return {
      kind:"owner_daily_brief",
      observedAt:new Date().toISOString(),
      currency:"BWP",
      cashPositionAvailable:Number(finance?.account_count||0)>0,
      cashPositionMinor:Number(finance?.account_count||0)>0?Number(finance?.cash_position_minor||0):null,
      financeAccountCount:Number(finance?.account_count||0),
      reconciliationExceptions:Number(reconciliation?.exception_count||0),
      reconciliationExposureMinor:Number(reconciliation?.exposure_minor||0),
      latestReconciliationAt:reconciliation?.latest_reconciliation_at||null,
      receivablesOutstandingMinor:0,
      receivablesOverdueMinor:0,
      overdueCompliance:Number(compliance?.overdue_count||0),
      complianceDue14d:Number(compliance?.due_14d_count||0),
      pendingWorkflows:Number(workflows?.pending_count||0),
      failedWorkflows:Number(workflows?.failed_count||0),
      criticalPerformanceSignals:Number(performance?.critical_count||0),
      contextFallback:true,
      sourceRefs:["finance_accounts","finance_transactions","finance_reconciliation_runs","compliance_obligations","workflow_jobs","performance_insights"]
    };
  }
}

async function financeSnapshot(env,tenantId){
  const row=await env.DB.prepare(`SELECT r.id,a.name account_name,r.statement_to,r.difference_minor,r.created_at
    FROM finance_reconciliation_runs r JOIN finance_accounts a ON a.id=r.account_id AND a.tenant_id=r.tenant_id
    WHERE r.tenant_id=? AND r.status='exception' ORDER BY r.created_at DESC,r.id DESC LIMIT 1`).bind(tenantId).first();
  return {
    kind:"finance_exception",
    observedAt:new Date().toISOString(),
    exception:row?{id:String(row.id),accountName:text(row.account_name,120),statementTo:String(row.statement_to||""),differenceMinor:Number(row.difference_minor||0),createdAt:row.created_at||null}:null,
    sourceRefs:["finance_reconciliation_runs","finance_accounts"]
  };
}

async function complianceSnapshot(env,tenantId){
  const context=await complianceContext(env,tenantId);
  return {kind:"compliance_followup",observedAt:context.sourceStatus.obligations.observedAt,obligationsAvailable:context.obligationsAvailable,overdueCount:context.overdueCount,due14dCount:context.dueWithin14Days,nextDueAt:context.nextDueAt,ruleCoverageStatus:context.ruleCoverageStatus,publishedRuleCount:context.publishedRuleCount,sourceRefs:["compliance_obligations","regulatory_rules"]};
}

async function operationsSnapshot(env,tenantId){
  const [summary,workflow]=await Promise.all([
    env.DB.prepare(`SELECT summary_date,generation_mode,metrics_json FROM daily_operations_summaries
      WHERE tenant_id=? ORDER BY summary_date DESC,created_at DESC LIMIT 1`).bind(tenantId).first(),
    env.DB.prepare(`SELECT
      SUM(CASE WHEN status IN ('queued','pending','retry') THEN 1 ELSE 0 END) pending_count,
      SUM(CASE WHEN status IN ('failed','dead') THEN 1 ELSE 0 END) failed_count
      FROM workflow_jobs WHERE tenant_id=?`).bind(tenantId).first()
  ]);
  const metrics=safeJson(summary?.metrics_json,{});
  return {
    kind:"operations_update",
    observedAt:new Date().toISOString(),
    latestSummaryDate:summary?.summary_date||null,
    summaryMode:summary?.generation_mode||null,
    reportingCoverage:Number(metrics?.coverage||0),
    pendingWorkflows:Number(workflow?.pending_count||0),
    failedWorkflows:Number(workflow?.failed_count||0),
    sourceRefs:["daily_operations_summaries","workflow_jobs"]
  };
}

async function snapshotForPurpose(env,tenantId,purpose){
  if(purpose==="owner_daily_brief")return ownerSnapshot(env,tenantId);
  if(purpose==="finance_exception")return financeSnapshot(env,tenantId);
  if(purpose==="compliance_followup")return complianceSnapshot(env,tenantId);
  if(purpose==="operations_update")return operationsSnapshot(env,tenantId);
  throw new Error("unsupported_purpose");
}

function buildDraft(purpose,snapshot,{date=gaboroneDate(),languagePreference={}}={}){
  const policy=deterministicLanguagePolicy(languagePreference),setswana=policy.render==="setswana";
  const footer=setswana?"Sekaseka mo Thebe Desk pele ga o romela kgotsa o tsaya kgato.":"Review in Thebe Desk before sending or acting.";
  if(purpose==="owner_daily_brief"){
    if(snapshot?.brief)return businessBriefText(snapshot.brief);
    const cashAvailable=snapshot.cashPositionAvailable!==false&&snapshot.cashPositionMinor!=null;
    return setswana?[
      `Thebe Desk · Kakaretso ya kgwebo · ${date}`,
      cashAvailable?`Madi a a rekotilweng: ${pula(snapshot.cashPositionMinor)} mo di-account di le ${Number(snapshot.financeAccountCount||0)}.`:"Cash position ga e ise e netefadiwe; ga go na active Finance Core account e e rekotilweng. Seno ga se re cash ke zero.",
      `Dikoloto tsa bareki: ${pula(snapshot.receivablesOutstandingMinor)} outstanding; ${pula(snapshot.receivablesOverdueMinor)} e fetile nako.`,
      `Reconciliation: diphapang di le ${Number(snapshot.reconciliationExceptions||0)}, exposure ${pula(snapshot.reconciliationExposureMinor)}.`,
      `Compliance: ${Number(snapshot.overdueCompliance||0)} e fetile nako, ${Number(snapshot.complianceDue14d||0)} e due mo malatsing a 14.`,
      `Operations: workflow di le ${Number(snapshot.pendingWorkflows||0)} pending, ${Number(snapshot.failedWorkflows||0)} di paletswe.`,
      footer
    ].join("\n"):[
      `Thebe Desk owner brief · ${date}`,
      cashAvailable?`Recorded cash: ${pula(snapshot.cashPositionMinor)} across ${Number(snapshot.financeAccountCount||0)} account(s).`:"Cash position unavailable: no active Finance Core account is recorded. The balance is unknown, not zero.",
      `Customer receivables: ${pula(snapshot.receivablesOutstandingMinor)} outstanding; ${pula(snapshot.receivablesOverdueMinor)} overdue.`,
      `Reconciliation: ${Number(snapshot.reconciliationExceptions||0)} exception(s), ${pula(snapshot.reconciliationExposureMinor)} exposure.`,
      `Compliance: ${Number(snapshot.overdueCompliance||0)} overdue, ${Number(snapshot.complianceDue14d||0)} due within 14 days.`,
      `Operations: ${Number(snapshot.pendingWorkflows||0)} pending, ${Number(snapshot.failedWorkflows||0)} failed workflow(s).`,
      footer
    ].join("\n");
  }
  if(purpose==="finance_exception"){
    if(!snapshot.exception)return setswana?[`Thebe Desk · Finance check · ${date}`,"Ga go na reconciliation exception e e sa rarabololwang e e rekotilweng.",footer].join("\n"):[`Thebe Desk finance check · ${date}`,"No unresolved reconciliation exception is currently recorded.",footer].join("\n");
    return setswana?[
      `Thebe Desk · Finance check · ${date}`,
      `${snapshot.exception.accountName||"Finance account"}: reconciliation difference ${pula(snapshot.exception.differenceMinor)} ya period e e felelang ${snapshot.exception.statementTo||"unknown"}.`,
      "Sekaseka source statement le ledger records pele ga o baakanya sengwe.",
      footer
    ].join("\n"):[
      `Thebe Desk finance check · ${date}`,
      `${snapshot.exception.accountName||"Finance account"}: reconciliation difference ${pula(snapshot.exception.differenceMinor)} for period ending ${snapshot.exception.statementTo||"unknown"}.`,
      "Review the source statement and ledger records before correcting anything.",
      footer
    ].join("\n");
  }
  if(purpose==="compliance_followup"){
    return setswana?[
      `Thebe Desk · Compliance follow-up · ${date}`,
      snapshot.obligationsAvailable===false?"Compliance obligations ga di a kgona go balwa; dipalo ga di itsiwe, ga se zero.":`${Number(snapshot.overdueCount||0)} obligation e fetile nako; ${Number(snapshot.due14dCount||0)} e due mo malatsing a 14.`,
      snapshot.obligationsAvailable===false?"Due date ga e itsiwe.":snapshot.nextDueAt?`Due date e e latelang e e rekotilweng: ${String(snapshot.nextDueAt).slice(0,10)}.`:"Ga go na upcoming due date e e rekotilweng jaanong.",
      snapshot.ruleCoverageStatus==="active"?"Published rules di teng; seno ga se netefatso ya compliance.":snapshot.ruleCoverageStatus==="inactive"?"Ga go na published rules tse di active; zero obligations ga se netefatso ya compliance.":"Rule coverage ga e a netefadiwa; sekaseka mo Thebe Desk.",
      "Netefatsa rule e e dirang le supporting evidence pele ga filing kgotsa submission.",
      footer
    ].join("\n"):[
      `Thebe Desk compliance follow-up · ${date}`,
      snapshot.obligationsAvailable===false?"Compliance obligations unavailable; counts are unknown, not zero.":`${Number(snapshot.overdueCount||0)} overdue obligation(s); ${Number(snapshot.due14dCount||0)} due within 14 days.`,
      snapshot.obligationsAvailable===false?"Next due date is unknown.":snapshot.nextDueAt?`Next recorded due date: ${String(snapshot.nextDueAt).slice(0,10)}.`:"No upcoming due date is currently recorded.",
      snapshot.ruleCoverageStatus==="active"?"Published rules exist; this is not compliance assurance.":snapshot.ruleCoverageStatus==="inactive"?"No active published rules are recorded; zero obligations do not establish compliance.":"Regulatory rule coverage could not be verified.",
      "Confirm the applicable rule and supporting evidence before filing or submitting anything.",
      footer
    ].join("\n");
  }
  if(purpose==="operations_update"){
    return setswana?[
      `Thebe Desk · Operations update · ${date}`,
      snapshot.latestSummaryDate?`Summary ya bofelo: ${snapshot.latestSummaryDate}; reporting coverage ${Number(snapshot.reportingCoverage||0)}%.`:"Ga go na daily-operations summary e e rekotilweng jaanong.",
      `Workflows: ${Number(snapshot.pendingWorkflows||0)} pending, ${Number(snapshot.failedWorkflows||0)} di paletswe.`,
      "Dirisa source reports pele ga employee kgotsa disciplinary decision.",
      footer
    ].join("\n"):[
      `Thebe Desk operations update · ${date}`,
      snapshot.latestSummaryDate?`Latest summary: ${snapshot.latestSummaryDate}; reporting coverage ${Number(snapshot.reportingCoverage||0)}%.`:"No daily-operations summary is currently recorded.",
      `Workflows: ${Number(snapshot.pendingWorkflows||0)} pending, ${Number(snapshot.failedWorkflows||0)} failed.`,
      "Use source reports before making any employee or disciplinary decision.",
      footer
    ].join("\n");
  }
  throw new Error("unsupported_purpose");
}
function parseObservation(value){try{return JSON.parse(String(value||"{}"))}catch{return {}}}
function publicIntent(row){return row?{id:String(row.id||""),runId:String(row.run_id||""),agentKey:String(row.agent_key||""),actionKey:String(row.action_key||""),decision:String(row.decision||""),decisionCode:String(row.decision_code||""),status:String(row.status||""),createdAt:row.created_at||null}:null}

async function replayIntent(env,tenantId,idempotencyKey){
  return await env.DB.prepare(`SELECT ai.id,ai.run_id,ai.agent_key,ai.action_key,ai.decision,ai.decision_code,ai.status,ai.payload_hash,ai.created_at,
      r.summary,r.observation_json
    FROM agent_action_intents ai LEFT JOIN agentic_runs r ON r.id=ai.run_id AND r.tenant_id=ai.tenant_id
    WHERE ai.tenant_id=? AND ai.idempotency_key=? LIMIT 1`).bind(tenantId,idempotencyKey).first();
}

export async function prepareWhatsAppPurposeForPrincipal({env,auth,purpose,idempotencyKey,source="app",sourceContext=null}){
  const normalizedPurpose=text(purpose,80),spec=ACTION_KEY_BY_PURPOSE[normalizedPurpose];
  if(!spec)return {status:400,body:{error:"unsupported_whatsapp_prepare_purpose",supported:Object.keys(ACTION_KEY_BY_PURPOSE)}};
  const agent=THEBE_AGENTS[spec.agentKey],definition=AGENT_ACTION_CATALOG[spec.actionKey];
  if(!agent||!definition||definition.level!==2||definition.humanReviewRequired!==true)return {status:503,body:{error:"whatsapp_prepare_policy_unavailable"}};
  const role=String(auth?.role||"").toLowerCase();
  if(!auth?.tenant_id||!auth?.user_id||!agent.allowedRoles.includes(role)||!definition.roles.includes(role))return {status:403,body:{error:"role_forbidden"}};

  const runtimeDecision=evaluateAgentRuntimeGuard({
    agentKey:spec.agentKey,
    actionKey:spec.actionKey,
    actorRole:role,
    tenantScoped:true,
    tenantId:String(auth.tenant_id),
    actorTenantId:String(auth.tenant_id),
    targetTenantId:String(auth.tenant_id),
    agentStatus:String(env?.AGENT_RUNTIME_ENABLED||"1")==="0"?"disabled":"enabled",
    killSwitchActive:["1","true","on"].includes(String(env?.AGENT_RUNTIME_KILL_SWITCH||"").trim().toLowerCase()),
    budgetStatus:String(env?.AGENT_RUNTIME_BUDGET_STATUS||"within_limit"),
    mode:"shadow",
    globalExecutionEnabled:false,
    phase:"phase1"
  });
  if(runtimeDecision.allowed!==true||runtimeDecision.executionAllowed!==false){
    return {status:409,body:{error:"whatsapp_prepare_runtime_guard_denied",decision:{code:runtimeDecision.code,guardVersion:runtimeDecision.guardVersion}}};
  }

  const idem=text(idempotencyKey,200);
  if(idem.length<8)return {status:400,body:{error:"idempotency_key_required"}};
  const sourceName=String(source||"app")==="whatsapp_inbound"?"whatsapp_inbound":"app";
  const providerMessageId=sourceName==="whatsapp_inbound"?text(sourceContext?.providerMessageId,200):"";
  if(sourceName==="whatsapp_inbound"&&!providerMessageId)return {status:400,body:{error:"whatsapp_inbound_source_invalid"}};
  const requestIdentity={purpose:normalizedPurpose,agentKey:spec.agentKey,actionKey:spec.actionKey};
  if(sourceName==="whatsapp_inbound"){
    requestIdentity.source=sourceName;
    requestIdentity.providerMessageId=providerMessageId;
    requestIdentity.userId=String(auth.user_id);
  }
  const requestHash=await sha256Hex(JSON.stringify(requestIdentity));
  const existing=await replayIntent(env,auth.tenant_id,idem);
  if(existing){
    if(String(existing.action_key)!==spec.actionKey||String(existing.payload_hash)!==requestHash)return {status:409,body:{error:"idempotency_key_conflict"}};
    return {status:200,body:{ok:true,replayed:true,purpose:normalizedPurpose,intent:publicIntent(existing),messagePreview:String(existing.summary||""),snapshot:parseObservation(existing.observation_json),policy:{humanReviewRequired:true,prepareOnly:true},execution:{performed:false,enabled:false,providerSend:false,recipientTargeting:false},delivery:sourceName==="whatsapp_inbound"?{replyToInbound:true,recipientLocked:true}:undefined}};
  }

  let snapshot;try{snapshot=await snapshotForPurpose(env,auth.tenant_id,normalizedPurpose)}catch{return {status:503,body:{error:"whatsapp_prepare_data_unavailable"}}}
  const languagePreference=await loadThebeLanguagePreference(env,auth.tenant_id);
  const rawPreview=buildDraft(normalizedPurpose,snapshot,{languagePreference});
  const messagePreview=normalizedPurpose==="owner_daily_brief"?rawPreview:languageEnvelope(rawPreview,languagePreference,"Draft e e laolwang");
  const decision=runtimeDecision.authority;
  if(decision?.allowed!==true||decision.executionAllowed!==false)return {status:409,body:{error:"whatsapp_prepare_policy_denied",decision}};

  const observation=sourceName==="whatsapp_inbound"
    ? {...snapshot,channel:"whatsapp_inbound",inbound:{providerMessageId,receivedAt:text(sourceContext?.receivedAt,80)||null,purpose:normalizedPurpose}}
    : snapshot;
  const runId=id(),intentId=id();
  try{
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO agentic_runs(id,tenant_id,requested_by_user_id,goal,status,generation_mode,confidence,observation_json,summary)
        VALUES(?,?,?,?, 'completed','deterministic_fallback','medium',?,?)`).bind(runId,auth.tenant_id,auth.user_id,`${sourceName==="whatsapp_inbound"?"Prepare inbound":"Prepare"} ${spec.label} for WhatsApp human review.`,JSON.stringify(observation),messagePreview),
      env.DB.prepare(`INSERT INTO agent_action_intents(id,tenant_id,run_id,proposal_id,agent_key,action_key,requested_by_user_id,delegation_id,mode,decision,decision_code,
        required_autonomy_level,amount_minor,payload_hash,idempotency_key,status)
        VALUES(?,?,?,NULL,?,?,?,NULL,'shadow',?,?,?,0,?,?,'review_required')`).bind(intentId,auth.tenant_id,runId,spec.agentKey,spec.actionKey,auth.user_id,decision.decision,decision.code,decision.requiredAutonomyLevel,requestHash,idem),
      env.DB.prepare(`INSERT INTO agentic_events(id,tenant_id,run_id,proposal_id,event_type,actor_user_id,detail_json)
        VALUES(?,?,?,NULL,'PLAN_GENERATED',?,?)`).bind(id(),auth.tenant_id,runId,auth.user_id,JSON.stringify({channel:sourceName==="whatsapp_inbound"?"whatsapp_inbound":"whatsapp",purpose:normalizedPurpose,actionKey:spec.actionKey,providerMessageId:providerMessageId||undefined,prepareOnly:true,providerSend:false,recipientTargeting:false}))
    ]);
  }catch{
    const replay=await replayIntent(env,auth.tenant_id,idem);
    if(replay&&String(replay.action_key)===spec.actionKey&&String(replay.payload_hash)===requestHash){
      return {status:200,body:{ok:true,replayed:true,purpose:normalizedPurpose,intent:publicIntent(replay),messagePreview:String(replay.summary||""),snapshot:parseObservation(replay.observation_json),policy:{humanReviewRequired:true,prepareOnly:true},execution:{performed:false,enabled:false,providerSend:false,recipientTargeting:false}}};
    }
    return {status:500,body:{error:"whatsapp_prepare_failed"}};
  }

  return {status:201,body:{
    ok:true,replayed:false,purpose:normalizedPurpose,
    intent:{id:intentId,runId,agentKey:spec.agentKey,actionKey:spec.actionKey,decision:decision.decision,decisionCode:decision.code,status:"review_required"},
    messagePreview,snapshot:observation,
    policy:{humanReviewRequired:true,prepareOnly:true,sourceRefs:snapshot.sourceRefs||[]},
    execution:{performed:false,enabled:false,providerSend:false,recipientTargeting:false},
    delivery:sourceName==="whatsapp_inbound"?{replyToInbound:true,recipientLocked:true}:undefined
  }};
}

async function prepareDraft({request,env,auth}){
  let body;try{body=await readJson(request)}catch(error){
    const status=error.message==="request_too_large"?413:error.message==="unsupported_content_encoding"?415:400;
    return json({error:error.message},status);
  }
  const unexpected=Object.keys(body||{}).find(key=>!ALLOWED_BODY_KEYS.has(key));
  if(unexpected)return json({error:"unsupported_field",field:unexpected},400);
  const result=await prepareWhatsAppPurposeForPrincipal({
    env,
    auth,
    purpose:text(body?.purpose,80),
    idempotencyKey:text(request.headers.get("idempotency-key"),200),
    source:"app"
  });
  return json(result.body,result.status);
}

export async function handleAgenticWhatsAppRequest({request,logicalPath,env}){
  if(!String(logicalPath||"").startsWith("/api/agentic/whatsapp"))return null;
  const auth=await authenticate(request,env);if(!auth)return json({error:"authentication_required"},401);
  if(!roleAllowed(auth,"owner","manager"))return json({error:"forbidden"},403);
  if(logicalPath==="/api/agentic/whatsapp/status"&&request.method==="GET"){
    return json({enabled:true,mode:"prepare_only",inboundMode:"governed_reads_plus_prepare",purposes:Object.entries(ACTION_KEY_BY_PURPOSE).map(([key,value])=>({key,label:value.label,agentKey:value.agentKey,actionKey:value.actionKey})),readQueries:Object.entries(WHATSAPP_READ_ACTIONS).map(([key,value])=>({key,label:value.label,agentKey:"thebe",actionKey:value.actionKey})),humanReviewRequired:true,providerSend:false,recipientTargeting:false,executionEnabled:false,readReplies:{inboundOnly:true,recipientLocked:true,financeMutation:false}});
  }
  if(logicalPath==="/api/agentic/whatsapp/prepare"&&request.method==="POST"){
    if(!originAllowed(request,env))return json({error:"origin_forbidden"},403);
    if(!csrfAllowed(request,auth))return json({error:"csrf_required"},403);
    return prepareDraft({request,env,auth});
  }
  return json({error:"not_found"},404);
}

export const __whatsappAgenticTest=Object.freeze({ACTION_KEY_BY_PURPOSE,WHATSAPP_READ_ACTIONS,buildDraft,buildReadReply,gaboroneDate,pula});
