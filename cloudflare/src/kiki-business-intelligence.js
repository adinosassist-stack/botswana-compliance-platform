import {financeReceivablesSummary} from './finance-receivables.js';
import {financePayablesSummary} from './finance-payables.js';
import {validateQuotationCustomPage} from '../../public/js/quotation-customizable-page-model.mjs';
import {previewJobCosting} from '../../server/project-job-costing-preview.js';
// Source-only, read-only private business intelligence. No model, bank link,
// payment, quote mutation, financial promise or external communication.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,90}$/.test(x);
const int=x=>Number.isSafeInteger(x);
const amount=x=>int(x)&&x>=0;
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const add=(a,b)=>{const n=a+b;if(!int(n))throw Error('amount_overflow');return n;};
const plusDays=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
const sum=a=>a.reduce(add,0);
const scoped=(x,s)=>x?.tenantId===s.tenantId&&x.ownerId===s.ownerId;
const categories=new Set(['payroll','rent','materials','transport','utilities','tax','loan','marketing','other']);
const directCategories=new Set(['materials','labour','subcontractors','transport','delivery','installation','equipment_hire','other']);
const horizons=[7,14,30];
const keys=['due7dMinor','due14dMinor','due30dMinor'];
const safe=(state,data={})=>({state,...data,readOnly:true,executionAllowed:false,cashMovementAuthorized:false});
const completeSummary=(s,d,source)=>s?.currency==='BWP'&&s?.businessDate===d&&s?.authority?.canonical===true&&s?.authority?.source===source&&amount(s.overdueMinor)&&amount(s.outstandingMinor)&&keys.every(k=>amount(s[k]))&&s.due7dMinor<=s.due14dMinor&&s.due14dMinor<=s.due30dMinor&&add(s.overdueMinor,s.due30dMinor)<=s.outstandingMinor;
const fail=x=>{throw Error(x)};
export function createKikiBusinessIntelligence({env,loadPlanningInputs,loadJobCostInputs,businessClock,now=Date.now,privatePilotEnabled=false}={}){
 if(!env?.DB||[loadPlanningInputs,loadJobCostInputs,businessClock].some(x=>typeof x!=='function'))fail('kiki_intelligence_configuration_required');
 const first=(sql,...a)=>env.DB.prepare(sql).bind(...a).first();
 async function owner(p){
  if(privatePilotEnabled!==true||p?.role!=='owner'||!id(p.id)||!id(p.tenantId))fail('kiki_intelligence_owner_required');
  const scope={tenantId:p.tenantId,ownerId:p.id};
  if((await first("SELECT 1 AS active FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active'",scope.tenantId,scope.ownerId))?.active!==1)fail('kiki_intelligence_owner_required');
  return scope;
 }
 return {
 async cashFlow(p){
  const s=await owner(p),at=now(),d=businessClock(new Date(at)).date;
  if(!int(at)||!date(d))fail('invalid_business_date');
  const plan=structuredClone(await loadPlanningInputs(s));
  if(!scoped(plan,s)||plan.currency!=='BWP'||plan.asOfDate!==d||!int(plan.confirmedAt)||plan.confirmedAt<=0||plan.confirmedAt>at||at-plan.confirmedAt>86400000||
     plan.openingCashConfirmed!==true||plan.allBusinessCashConfirmed!==true||!amount(plan.openingCashMinor)||plan.additionalObligationsConfirmed!==true||!Array.isArray(plan.additionalObligations)||plan.additionalObligations.length>250)
    return safe('needs_details',{questions:['Confirm today’s available business cash and planned outflows not already recorded as supplier bills.']});
  const seen=new Set();
  for(const e of plan.additionalObligations){
   if(!scoped(e,s)||!id(e.id)||seen.has(e.id)||!date(e.dueOn)||!amount(e.amountMinor)||e.amountMinor===0||e.ownerConfirmed!==true||
      e.notInRecordedPayables!==true||e.payableId!=null||!categories.has(e.category))return safe('needs_details',{questions:['Confirm distinct business obligations and exclude bills already recorded in payables.']});
   seen.add(e.id);
  }
  let receivable=null,payable=null;
  try{[receivable,payable]=await Promise.all([financeReceivablesSummary(env,s.tenantId,{businessDate:d}),financePayablesSummary(env,s.tenantId,{businessDate:d})]);}catch{}
  await owner(p);
  if(!completeSummary(receivable,d,'finance_invoices_plus_transaction_allocations')||payable?.available!==true||!completeSummary(payable,d,'finance_payables_plus_transaction_allocations'))
    return safe('source_unavailable',{asOfDate:d,openingCashMinor:plan.openingCashMinor,sourceCoverage:'incomplete',forecast:null,questions:['Refresh the receivables and payables records before calculating a cash forecast.']});
  // Recheck owner-confirmed planning evidence after the source reads. No claim
  // of a live bank balance. Existing summary aggregate totals are not list-capped.
  if(JSON.stringify(plan)!==JSON.stringify(await loadPlanningInputs(s)))return safe('refresh_required');
  const result=horizons.map((n,i)=>{
    const throughDate=plusDays(d,n),planned=sum(plan.additionalObligations.filter(e=>e.dueOn<=throughDate).map(e=>e.amountMinor));
    // Existing summary includes due today through horizon, and overdue separately.
    const recordedPayables=add(payable.overdueMinor,payable[keys[i]]),outflows=add(recordedPayables,planned);
    const expectedReceivables=receivable[keys[i]]; // overdue invoices separately flagged, not projected as certain receipts
    const conservative=add(plan.openingCashMinor,-outflows),ifCollected=add(conservative,expectedReceivables);
    return {throughDate,horizonDays:n,openingCashMinor:plan.openingCashMinor,recordedPayablesMinor:recordedPayables,additionalObligationsMinor:planned,totalOutflowsMinor:outflows,scheduledReceivablesMinor:expectedReceivables,conservativeClosingMinor:conservative,ifScheduledReceivablesCollectedMinor:ifCollected,shortfallWithoutReceiptsMinor:Math.max(0,-conservative),shortfallEvenIfCollectedMinor:Math.max(0,-ifCollected)};
  });
  const firstGap=result.find(r=>r.conservativeClosingMinor<0);
  return safe('scenario_ready',{asOfDate:d,currency:'BWP',openingCashAuthority:'owner_confirmed_not_bank_verified',sourceCoverage:'recorded_finance_and_owner_plan_not_exhaustive',overdueReceivablesToReviewMinor:receivable.overdueMinor,overduePayablesMinor:payable.overdueMinor,forecast:result,
   firstRiskHorizon:firstGap?.horizonDays??null,firstRiskThroughDate:firstGap?.throughDate??null,scenarioAssumptions:['Conservative assumes no future receipts.','Alternative assumes scheduled, not overdue, invoices are collected by their due dates.','Payables and owner-confirmed obligations may change.']});
 },
 async jobMargin(p,selectionId){
  const s=await owner(p);
  if(!id(selectionId))fail('kiki_profit_selection_required');
  const plan=structuredClone(await loadJobCostInputs({...s,selectionId}));
  if(!scoped(plan,s)||plan.selectionId!==selectionId||plan.ownerSelected!==true||!id(plan.quoteId)||!int(plan.quoteRevision)||plan.quoteRevision<1||!int(plan.expiresAt)||plan.expiresAt<=now()||plan.costCoverageConfirmed!==true||plan.costsTaxConsistentConfirmed!==true||
     !int(plan.targetMarginBps)||plan.targetMarginBps<0||plan.targetMarginBps>=10000||!Array.isArray(plan.additionalDirectCosts)||plan.additionalDirectCosts.length>100)
    return safe('needs_cost_details',{questions:['Confirm the quotation, direct cost coverage, tax treatment and target gross margin.']});
  const seen=new Set(),extra=[];
  for(const x of plan.additionalDirectCosts){
   if(!scoped(x,s)||!id(x.id)||seen.has(x.id)||!amount(x.costMinor)||x.ownerConfirmed!==true||x.notInLineCosts!==true||!directCategories.has(x.category))
    return safe('needs_cost_details',{questions:['Confirm distinct direct job costs, excluding general overhead, financing and already itemised costs.']});
   seen.add(x.id);extra.push(x.costMinor);
  }
  if(env.QUOTATION_COMMERCIAL_ENABLED!=='true')return safe('source_unavailable');
  const r=await first("SELECT tenant_id,id,kind,status,revision,document_json,total_minor FROM quotation_commercial_documents WHERE tenant_id=? AND id=?",s.tenantId,plan.quoteId);
  if(!r||r.tenant_id!==s.tenantId||r.kind!=='quote'||!['draft','issued'].includes(r.status)||r.revision!==plan.quoteRevision)return safe('refresh_required');
  let d;try{d=validateQuotationCustomPage(JSON.parse(r.document_json))}catch{return safe('source_unavailable');}
  if(d.totalCents!==r.total_minor||d.costCents===null||!amount(d.costCents)||d.items.some(i=>!amount(i.unitCostCents)))return safe('needs_cost_details',{questions:['Enter every item’s direct cost, including explicitly confirmed zero-cost items.']});
  const net=add(d.totalCents,-d.taxCents);
  if(net<=0)return safe('needs_cost_details',{questions:['Confirm positive pre-tax selling revenue.']});
  const costs=add(d.costCents,sum(extra));
  const job=previewJobCosting({tenantId:s.tenantId,projectId:r.id,revenueThebe:net,materials:[{costThebe:d.costCents}],otherCosts:extra.map(costThebe=>({costThebe}))});
  const denominator=BigInt(10000-plan.targetMarginBps),numerator=BigInt(costs)*10000n;
  const required=Number((numerator+denominator-1n)/denominator);
  if(!amount(required))return safe('source_unavailable');
  const current=await first("SELECT revision,document_json,total_minor FROM quotation_commercial_documents WHERE tenant_id=? AND id=?",s.tenantId,plan.quoteId);
  await owner(p);
  if(!current||current.revision!==r.revision||current.document_json!==r.document_json||current.total_minor!==r.total_minor||JSON.stringify(plan)!==JSON.stringify(await loadJobCostInputs({...s,selectionId})))return safe('refresh_required');
  return safe('margin_review',{quoteId:r.id,quoteRevision:r.revision,currency:'BWP',netRevenueMinor:net,directCostsMinor:costs,estimatedContributionMinor:job.profitThebe,estimatedContributionMarginPercent:job.marginPercent,targetMarginBps:plan.targetMarginBps,minimumNetPriceForTargetMarginMinor:required,netPriceGapMinor:Math.max(0,required-net),belowTarget:net<required,notCompanyNetProfit:true,cashCollectedNotInferred:true});
 }
 };
}
