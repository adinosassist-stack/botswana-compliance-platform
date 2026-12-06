export const BUSINESS_ANALYTICS_VERSION="2026-09-27.v175";

const frozen=value=>Object.freeze(value);
const number=value=>Number.isFinite(Number(value))?Number(value):0;
const optionalNumber=value=>value==null||!Number.isFinite(Number(value))?null:Number(value);
const ratioPct=value=>value==null||!Number.isFinite(Number(value))?null:Math.round(Number(value)*1000)/10;

function signal(key,severity,title,detail,sourceRefs=[]){
  return frozen({
    key,
    severity,
    title:String(title||"").slice(0,180),
    detail:String(detail||"").slice(0,420),
    sourceRefs:frozen(sourceRefs.slice(0,12)),
    readOnly:true,
    executionAllowed:false
  });
}
function severityRank(value){return value==="high"?0:value==="medium"?1:2}
function dataReadiness({moneyAvailable,reconciliationCurrent,operationsAvailable}){
  if(!moneyAvailable)return "limited";
  if(!reconciliationCurrent||!operationsAvailable)return "partial";
  return "strong";
}

export function buildBusinessAnalytics(context={}){
  const finance=context?.finance||{},reconciliation=finance?.reconciliation||{};
  const receivables=finance?.receivables||{},payables=finance?.payables||{};
  const money=context?.moneyIntelligence||{},trend=money?.trend||{},current30=trend?.current30||{},prior30=trend?.prior30||{};
  const scenario=money?.scenario||{},commitmentStress=money?.commitmentStress||{};
  const operations=context?.operations||{},compliance=context?.compliance||{},sales=context?.sales||{},property=context?.property||{};
  const propertyAvailable=property?.available===true;
  const cashPositionAvailable=finance?.cashPositionAvailable===true||(finance?.cashPositionAvailable==null&&finance?.cashPositionMinor!=null);
  const valuationServices=property?.valuationServices||{};
  const valuationServicesAvailable=valuationServices?.available===true;
  const signals=[];

  if(!cashPositionAvailable)signals.push(signal(
    "finance_cash_position_unavailable","medium","Finance cash position is not configured",
    "No active Finance Core account is recorded. Cash is unknown, not zero; add an account and record its opening balance before relying on cash-position analysis.",
    ["finance_accounts"]
  ));
  const reconciliationEvidence=Number.isSafeInteger(reconciliation?.unresolvedCount)&&reconciliation.unresolvedCount>=0&&
    (reconciliation?.stale===true||reconciliation?.stale===false);
  if(!reconciliationEvidence)signals.push(signal(
    "finance_reconciliation_evidence_unavailable","medium","Finance reconciliation evidence unavailable",
    "A current reconciliation status cannot be confirmed until the canonical unresolved count and freshness state are available.",
    ["finance_reconciliation_runs"]
  ));
  if(reconciliationEvidence&&reconciliation.unresolvedCount>0)signals.push(signal(
    "finance_reconciliation_exceptions","high","Finance reconciliation needs attention",
    `${Number(reconciliation.unresolvedCount||0)} unresolved reconciliation exception(s) remain across the canonical Finance Core.`,
    ["finance_reconciliation_runs"]
  ));
  else if(reconciliationEvidence&&reconciliation?.stale===true)signals.push(signal(
    "finance_reconciliation_stale","medium","Finance reconciliation is stale",
    "Refresh reconciliation before relying on cash analytics for management decisions.",
    ["finance_reconciliation_runs"]
  ));
  if(Number(receivables?.overdueMinor||0)>0)signals.push(signal(
    "overdue_receivables","high","Overdue customer money needs collection",
    `${Number(receivables.overdueInvoiceCount||0)} issued invoice(s) are overdue. Analytics reports the recorded balance only and does not assume collection.`,
    ["finance_invoices","finance_invoice_allocations"]
  ));
  if(Number(commitmentStress?.shortfallMinor||0)>0)signals.push(signal(
    "payables_cover_shortfall","high","Recorded cash does not cover near-term supplier commitments",
    "Recorded cash is below overdue plus next-14-day supplier payables. Other future outflows and future collections are excluded.",
    ["finance_accounts","finance_payables","finance_payable_allocations"]
  ));
  if(number(current30?.net)<0)signals.push(signal(
    "negative_30d_cash_movement","medium","30-day cash movement is negative",
    "Recorded cash outflows exceeded recorded inflows over the latest 30-day period. This is cash movement, not accounting profit.",
    ["finance_transactions"]
  ));
  if(optionalNumber(trend?.outflowChangePct)!==null&&Number(trend.outflowChangePct)>=0.15)signals.push(signal(
    "outflow_acceleration","medium","Cash outflows increased versus the prior 30 days",
    `Recorded 30-day outflows increased by ${Math.round(Number(trend.outflowChangePct)*100)}% versus the preceding 30-day period.`,
    ["finance_transactions"]
  ));
  if(Number(operations?.criticalPerformanceSignals||0)>0)signals.push(signal(
    "critical_operating_signals","high","Critical operating signals are open",
    `${Number(operations.criticalPerformanceSignals||0)} critical operating signal(s) remain open or acknowledged.`,
    ["performance_insights","daily_operations_summaries"]
  ));
  if(String(compliance?.ruleCoverageStatus||"")==="inactive")signals.push(signal(
    "compliance_rule_coverage_inactive","high","Compliance rule coverage is inactive",
    `No published regulatory rules are active. ${Number(compliance?.approvedUnpublishedRuleCount||0)} approved rule(s) remain unpublished. A zero overdue count is not compliance assurance.`,
    ["regulatory_rules","regulatory_rule_reviews","regulatory_sources"]
  ));
  else if(String(compliance?.ruleCoverageStatus||"")==="unknown")signals.push(signal(
    "compliance_rule_coverage_unknown","medium","Compliance rule coverage could not be verified",
    "Thebe could not verify published regulatory rule coverage and will not infer assurance from a zero obligation count.",
    ["regulatory_rules"]
  ));
  if(Number(compliance?.overdueCount||0)>0)signals.push(signal(
    "overdue_compliance","high","Compliance actions are overdue",
    `${Number(compliance.overdueCount||0)} tracked compliance obligation(s) are overdue.`,
    ["compliance_obligations"]
  ));
  if(Number(sales?.dormantQuotationCount||0)>0)signals.push(signal(
    "dormant_sales_pipeline","medium","Dormant quotations need follow-up",
    `${Number(sales.dormantQuotationCount||0)} owner-recorded quotation(s) have passed the configured dormancy threshold.`,
    ["app_state.active_company.salesIntelligence"]
  ));
  // Operating-income proxy is not accounting profit or a professional valuation.
  if(propertyAvailable&&property?.netOperatingIncomeProxyMinor!=null&&Number.isFinite(Number(property.netOperatingIncomeProxyMinor))&&Number(property.netOperatingIncomeProxyMinor)<0)signals.push(signal(
    "property_negative_operating_income_proxy","high","Property portfolio operating costs exceed recorded rent",
    "The canonical property register reports a negative annual net operating income proxy. Review rent, operating-cost inputs and record freshness; this is not an accounting profit calculation.",
    ["property_assets","property_operating_snapshots"]
  ));
  if(propertyAvailable&&Number(property?.unvaluedAssetCount||0)>0)signals.push(signal(
    "property_valuation_coverage","medium","Property portfolio has valuation coverage gaps",
    `${Number(property.unvaluedAssetCount||0)} active property asset(s) do not yet have a recorded professional valuation report.`,
    ["property_assets","property_professional_valuations"]
  ));
  if(propertyAvailable&&Number(property?.staleProfessionalValuationCount||0)>0)signals.push(signal(
    "property_professional_valuation_stale","medium","Some professional property valuations are older than 12 months",
    `${Number(property.staleProfessionalValuationCount||0)} active property asset(s) have a latest recorded professional valuation older than 12 months.`,
    ["property_professional_valuations"]
  ));
  if(propertyAvailable&&Number(property?.professionalValuationRenewalDueCount||0)>0)signals.push(signal(
    "property_valuation_review_due","medium","Professional property valuation review is due",
    `${Number(property.professionalValuationRenewalDueCount||0)} active property asset(s) have a recorded valuation review reminder that is due. A reminder is not a statement that a valuation has legally expired.`,
    ["property_professional_valuations"]
  ));
  else if(propertyAvailable&&Number(property?.professionalValuationRenewalDueSoonCount||0)>0)signals.push(signal(
    "property_valuation_review_due_soon","medium","Professional property valuation review is due soon",
    `${Number(property.professionalValuationRenewalDueSoonCount||0)} active property asset(s) have a recorded valuation review reminder due within 60 days.`,
    ["property_professional_valuations"]
  ));
  if(propertyAvailable&&Number(property?.valuationReportEvidenceGapCount||0)>0)signals.push(signal(
    "property_valuation_report_evidence_gap","medium","Signed valuation-report evidence is incomplete",
    `${Number(property.valuationReportEvidenceGapCount||0)} valued property asset(s) do not have linked approved, malware-scan-clean signed-report evidence.`,
    ["property_professional_valuations","property_valuation_evidence_links","evidence"]
  ));
  if(valuationServicesAvailable&&Number(valuationServices?.payableQuoteCount||0)>0)signals.push(signal(
    "property_valuation_quote_payment_due","medium","Professional valuation quotes await payment",
    `${Number(valuationServices.payableQuoteCount||0)} payable professional valuation quote(s) total P${Number(valuationServices.payableQuoteValueBwp||0).toLocaleString("en-BW")}.`,
    ["property_valuation_service_requests","service_orders"]
  ));
  if(valuationServicesAvailable&&Number(valuationServices?.expiredQuoteCount||0)>0)signals.push(signal(
    "property_valuation_quote_expired","medium","Professional valuation quotes need refresh",
    `${Number(valuationServices.expiredQuoteCount||0)} awaiting-payment valuation quote(s) expired before payment, representing P${Number(valuationServices.expiredQuoteValueBwp||0).toLocaleString("en-BW")} in quoted value.`,
    ["property_valuation_service_requests"]
  ));

  signals.sort((a,b)=>severityRank(a.severity)-severityRank(b.severity)||a.key.localeCompare(b.key));

  const moneyAvailable=money?.available===true;
  const reconciliationCurrent=reconciliationEvidence&&reconciliation.unresolvedCount===0&&reconciliation.stale===false;
  const operationsAvailable=!!operations?.latestSummaryDate;
  const readiness=dataReadiness({moneyAvailable:moneyAvailable&&cashPositionAvailable,reconciliationCurrent,operationsAvailable});
  const highCount=signals.filter(item=>item.severity==="high").length;
  const mediumCount=signals.filter(item=>item.severity==="medium").length;

  return frozen({
    version:BUSINESS_ANALYTICS_VERSION,
    observedAt:context?.observedAt||null,
    businessDate:context?.businessDate||null,
    market:context?.market||null,
    summary:frozen({
      attentionCount:signals.length,
      highAttentionCount:highCount,
      mediumAttentionCount:mediumCount,
      headline:highCount
        ?`${highCount} high-attention business signal(s) need review.`
        :signals.length
          ?`${signals.length} management signal(s) are worth reviewing.`
          :"No configured analytics threshold is currently crossed."
    }),
    domains:frozen({
      money:frozen({
        available:moneyAvailable,
        cashPositionAvailable,
        cashPositionMinor:cashPositionAvailable?optionalNumber(finance?.cashPositionMinor):null,
        current30InflowMinor:optionalNumber(current30?.inflow),
        current30OutflowMinor:optionalNumber(current30?.outflow),
        current30NetCashMovementMinor:optionalNumber(current30?.net),
        prior30InflowMinor:number(prior30?.inflow),
        prior30OutflowMinor:number(prior30?.outflow),
        inflowChangePct:optionalNumber(trend?.inflowChangePct),
        outflowChangePct:optionalNumber(trend?.outflowChangePct),
        cashFlowMarginProxyPct:optionalNumber(scenario?.cashFlowMarginProxyPct),
        estimatedRunwayDays:optionalNumber(money?.assumptions?.estimatedRunwayDays),
        reconciliationCurrent,
        unresolvedReconciliationCount:reconciliationEvidence?reconciliation.unresolvedCount:null,
        overdueReceivablesMinor:optionalNumber(receivables?.overdueMinor),
        outstandingReceivablesMinor:optionalNumber(receivables?.outstandingMinor),
        overduePayablesMinor:optionalNumber(payables?.overdueMinor),
        payablesDue14dMinor:optionalNumber(payables?.due14dMinor),
        payableCoverage14dRatio:optionalNumber(commitmentStress?.coverageRatio),
        payableShortfall14dMinor:optionalNumber(commitmentStress?.shortfallMinor),
        accountingProfitAvailable:false,
        qualification:"Cash analytics are derived from canonical finance records; cash movement and margin proxies are not accounting profit."
      }),
      sales:frozen({
        available:context?.sales?.restricted!==true,
        openQuotationCount:number(sales?.openQuotationCount),
        openQuotationValueBwp:number(sales?.openQuotationValueBwp),
        dormantQuotationCount:number(sales?.dormantQuotationCount),
        dormantQuotationValueBwp:number(sales?.dormantQuotationValueBwp),
        basis:"owner_recorded_sales_pipeline"
      }),
      operations:frozen({
        available:operationsAvailable,
        latestSummaryDate:operations?.latestSummaryDate||null,
        latestCoverage:optionalNumber(operations?.latestCoverage),
        pendingWorkflowCount:number(operations?.pendingWorkflowCount),
        failedWorkflowCount:number(operations?.failedWorkflowCount),
        openPerformanceSignals:number(operations?.openPerformanceSignals),
        criticalPerformanceSignals:number(operations?.criticalPerformanceSignals)
      }),
      compliance:frozen({
        available:true,
        overdueCount:number(compliance?.overdueCount),
        dueWithin14Days:number(compliance?.dueWithin14Days),
        nextDueAt:compliance?.nextDueAt||null,
        publishedRuleCount:optionalNumber(compliance?.publishedRuleCount),
        approvedUnpublishedRuleCount:optionalNumber(compliance?.approvedUnpublishedRuleCount),
        ruleCoverageStatus:["active","inactive","unknown"].includes(String(compliance?.ruleCoverageStatus||""))
          ?String(compliance.ruleCoverageStatus)
          :"unknown",
        coverageActive:String(compliance?.ruleCoverageStatus||"unknown")==="active"
      }),
      property:frozen({
        underwritingToolAvailable:true,
        portfolioAnalyticsAvailable:propertyAvailable,
        professionalValuationWorkflowAvailable:propertyAvailable,
        valuationServicesAvailable:valuationServicesAvailable,
        valuationServiceAwaitingPaymentCount:number(valuationServices?.awaitingPaymentCount),
        valuationServiceAwaitingPaymentValueBwp:number(valuationServices?.awaitingPaymentValueBwp),
        valuationServicePayableQuoteCount:number(valuationServices?.payableQuoteCount),
        valuationServicePayableQuoteValueBwp:number(valuationServices?.payableQuoteValueBwp),
        valuationServiceExpiredQuoteCount:number(valuationServices?.expiredQuoteCount),
        valuationServiceExpiredQuoteValueBwp:number(valuationServices?.expiredQuoteValueBwp),
        valuationServiceInProgressCount:number(valuationServices?.inProgressCount),
        valuationServiceCompletedCount:number(valuationServices?.completedCount),
        valuationServiceCompletedValueBwp:number(valuationServices?.completedServiceValueBwp),
        assetCount:number(property?.assetCount),
        valuedAssetCount:number(property?.valuedAssetCount),
        unvaluedAssetCount:number(property?.unvaluedAssetCount),
        staleProfessionalValuationCount:number(property?.staleProfessionalValuationCount),
        professionalValuationRenewalDueCount:number(property?.professionalValuationRenewalDueCount),
        professionalValuationRenewalDueSoonCount:number(property?.professionalValuationRenewalDueSoonCount),
        valuationReportEvidenceGapCount:number(property?.valuationReportEvidenceGapCount),
        acquisitionCostMinor:number(property?.acquisitionCostMinor),
        annualRentMinor:number(property?.annualRentMinor),
        annualOperatingCostMinor:number(property?.annualOperatingCostMinor),
        netOperatingIncomeProxyMinor:number(property?.netOperatingIncomeProxyMinor),
        debtBalanceMinor:number(property?.debtBalanceMinor),
        recordedProfessionalValueMinor:number(property?.recordedProfessionalValueMinor),
        valuationCoveragePct:optionalNumber(property?.valuationCoveragePct),
        debtToRecordedProfessionalValueRatio:optionalNumber(property?.debtToRecordedProfessionalValueRatio),
        authoritativeValueBasis:"recorded_external_professional_reports_only",
        thebeMarketValuation:false,
        reason:propertyAvailable
          ?"Portfolio analytics use the canonical property register. Market values are included only from recorded external professional valuation reports."
          :"Property underwriting remains available, but canonical portfolio records are not yet readable."
      })
    }),
    changes:frozen({
      inflowChangePct:optionalNumber(trend?.inflowChangePct),
      outflowChangePct:optionalNumber(trend?.outflowChangePct),
      inflowChangePercentagePoints:ratioPct(trend?.inflowChangePct),
      outflowChangePercentagePoints:ratioPct(trend?.outflowChangePct),
      comparisonWindow:"latest_30_days_vs_previous_30_days"
    }),
    signals:frozen(signals),
    dataQuality:frozen({
      readiness,
      financeReconciliationCurrent:reconciliationCurrent,
      moneyIntelligenceAvailable:moneyAvailable,
      operationsSummaryAvailable:operationsAvailable,
      ownerEnteredSalesPresent:Number(sales?.openQuotationCount||0)+Number(sales?.dormantQuotationCount||0)>0,
      rule:"Analytics must expose missing or stale source evidence rather than fill gaps with AI-generated facts."
    }),
    authority:frozen({
      readOnly:true,
      executionAllowed:false,
      formalForecast:false,
      accountingProfitClaim:false,
      propertyMarketValuation:false,
      registeredValuerSignOffRequiredForProfessionalValuation:true
    }),
    provenance:frozen({
      authoritative:frozen([
        "finance_accounts","finance_transactions","finance_reconciliation_runs","finance_invoices","finance_invoice_allocations",
        "finance_payables","finance_payable_allocations","property_assets","property_professional_valuations","property_valuation_evidence_links","property_operating_snapshots","daily_operations_summaries","performance_insights","compliance_obligations"
      ]),
      ownerEntered:frozen(["app_state.active_company.salesIntelligence","business_memory_items"]),
      rule:"Authoritative records, derived analytics and owner-entered assumptions remain visibly separated."
    })
  });
}

export const __businessAnalyticsTest=frozen({dataReadiness});
