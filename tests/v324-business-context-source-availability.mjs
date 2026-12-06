import assert from "node:assert/strict";
import {__businessContextTest,BUSINESS_CONTEXT_VERSION} from "../cloudflare/src/business-context.js";

function envWith({workflow={pending_count:0,failed_count:0,next_due_at:null},summary=null,performance={open_count:0,critical_count:0,warning_count:0,latest_signal_at:null},compliance={overdue_count:0,due_14d_count:0,next_due_at:null},rules={published_rule_count:0,approved_unpublished_rule_count:0},fail=[]}={}){
  return {
    DB:{
      prepare(sql){
        const query=String(sql);
        const source=query.includes("FROM workflow_jobs")?"workflow":query.includes("FROM daily_operations_summaries")?"summary":query.includes("FROM performance_insights")?"performance":query.includes("FROM compliance_obligations")?"compliance":query.includes("FROM regulatory_rules")?"rules":"other";
        return {
          bind(){return this},
          async first(){
            if(fail.includes(source))throw new Error(`${source}_unavailable`);
            if(source==="workflow")return workflow;
            if(source==="summary")return summary;
            if(source==="performance")return performance;
            if(source==="compliance")return compliance;
            if(source==="rules")return rules;
            return null;
          }
        };
      }
    }
  };
}

assert.equal(BUSINESS_CONTEXT_VERSION,"2026-09-27.v175","availability hardening is backward-compatible with the existing business-context contract version");

const empty=await __businessContextTest.operationsContext(envWith(),"tenant-1");
assert.equal(empty.available,true,"successful empty operational reads must remain available");
assert.equal(empty.pendingWorkflowCount,0);
assert.equal(empty.failedWorkflowCount,0);
assert.equal(empty.openPerformanceSignals,0);
assert.equal(empty.criticalPerformanceSignals,0);
assert.equal(empty.sourceStatus.dailyOperations.available,true);
assert.equal(empty.sourceStatus.dailyOperations.recordPresent,false,"no daily summary is different from a failed summary read");

const workflowFailure=await __businessContextTest.operationsContext(envWith({fail:["workflow"]}),"tenant-1");
assert.equal(workflowFailure.available,false);
assert.equal(workflowFailure.sourceStatus.workflowJobs.available,false);
assert.equal(workflowFailure.pendingWorkflowCount,null,"failed workflow read must be unknown, not zero");
assert.equal(workflowFailure.failedWorkflowCount,null,"failed workflow read must be unknown, not zero");
assert.equal(workflowFailure.criticalPerformanceSignals,0,"other successful sources remain usable");

const performanceFailure=await __businessContextTest.operationsContext(envWith({fail:["performance"]}),"tenant-1");
assert.equal(performanceFailure.available,false);
assert.equal(performanceFailure.sourceStatus.performanceInsights.available,false);
assert.equal(performanceFailure.openPerformanceSignals,null);
assert.equal(performanceFailure.criticalPerformanceSignals,null,"failed signal read must be unknown, not zero");

const complianceEmpty=await __businessContextTest.complianceContext(envWith(),"tenant-1");
assert.equal(complianceEmpty.obligationsAvailable,true,"a successful empty obligations query is a known zero");
assert.equal(complianceEmpty.overdueCount,0);
assert.equal(complianceEmpty.dueWithin14Days,0);
const complianceFailure=await __businessContextTest.complianceContext(envWith({fail:["compliance"]}),"tenant-1");
assert.equal(complianceFailure.obligationsAvailable,false);
assert.equal(complianceFailure.overdueCount,null,"failed compliance read must be unknown, not zero");
assert.equal(complianceFailure.dueWithin14Days,null,"failed compliance read must be unknown, not zero");
assert.equal(complianceFailure.sourceStatus.obligations.available,false);
const rulesFailure=await __businessContextTest.complianceContext(envWith({fail:["rules"]}),"tenant-1");
assert.equal(rulesFailure.obligationsAvailable,true);
assert.equal(rulesFailure.ruleCoverageStatus,"unknown");
assert.equal(rulesFailure.sourceStatus.regulatoryRules.available,false);

const unavailableContext={
  market:{code:"BW",currency:"BWP"},
  finance:{cashPositionMinor:0,receivables:{outstandingMinor:0},payables:{},reconciliation:{},today:{}},
  compliance:{obligationsAvailable:false,sourceStatus:complianceFailure.sourceStatus,ruleCoverageStatus:"unknown",overdueCount:null,dueWithin14Days:null},
  operations:workflowFailure,
  sales:{dormantQuotationCount:0,dormantQuotationValueBwp:0},
  moneyIntelligence:{},
  durableMemory:{items:[]},
  provenance:{availability:{
    ownerWorkspaceProfile:{available:false,recordPresent:null,observedAt:"2026-10-11T08:00:00.000Z"},
    businessMemory:{available:false,recordPresent:null,observedAt:"2026-10-11T08:00:00.000Z"}
  }},
  businessDate:"2026-10-11"
};
const priorities=__businessContextTest.deriveBusinessPriorities(unavailableContext);
assert.ok(priorities.some(item=>item.key==="operations_data_unavailable"),"unavailable operational sources must produce a review priority rather than an all-clear");
assert.ok(priorities.some(item=>item.key==="compliance_obligations_unavailable"),"unavailable compliance obligations must produce a review priority rather than an all-clear");
assert.ok(priorities.some(item=>item.key==="owner_workspace_profile_unavailable"),"unavailable owner workspace profile must be disclosed");
assert.ok(priorities.some(item=>item.key==="business_memory_unavailable"),"unavailable owner-confirmed business memory must be disclosed");
const headline=__businessContextTest.briefHeadline({finance:unavailableContext.finance,receivables:unavailableContext.finance.receivables,compliance:unavailableContext.compliance,ops:workflowFailure,language:{render:"english"},marketCode:"BW"});
assert.match(headline,/Operations status unavailable/);
assert.match(headline,/Compliance obligations unavailable/);
assert.doesNotMatch(headline,/0 failed workflow/);

const brief=__businessContextTest.buildDailyBusinessBrief(unavailableContext);
assert.equal(brief.metrics.operationsAvailable,false);
assert.equal(brief.metrics.pendingWorkflowCount,null);
assert.equal(brief.metrics.failedWorkflowCount,null);
assert.equal(brief.metrics.operationsSourceStatus.workflowJobs.available,false);
assert.equal(brief.metrics.complianceAvailable,false);
assert.equal(brief.metrics.overdueComplianceCount,null);
assert.equal(brief.metrics.complianceSourceStatus.obligations.available,false);
assert.equal(brief.metrics.ownerWorkspaceProfileAvailable,false);
assert.equal(brief.metrics.businessMemoryAvailable,false);
assert.match(__businessContextTest.businessBriefText(brief),/Owner workspace profile could not be read/);
assert.match(__businessContextTest.businessBriefText(brief),/Owner-confirmed business memory could not be read/);

const knownEmptyMemoryContext={
  ...unavailableContext,
  provenance:{availability:{
    ownerWorkspaceProfile:{available:true,recordPresent:false,observedAt:"2026-10-11T08:00:00.000Z"},
    businessMemory:{available:true,recordPresent:false,observedAt:"2026-10-11T08:00:00.000Z"}
  }}
};
const knownEmptyBrief=__businessContextTest.buildDailyBusinessBrief(knownEmptyMemoryContext);
assert.equal(knownEmptyBrief.metrics.ownerWorkspaceProfileAvailable,true);
assert.equal(knownEmptyBrief.metrics.ownerWorkspaceProfileRecordPresent,false);
assert.equal(knownEmptyBrief.metrics.businessMemoryAvailable,true);
assert.equal(knownEmptyBrief.metrics.businessMemoryRecordPresent,false);
assert.match(__businessContextTest.businessBriefText(knownEmptyBrief),/No active owner-confirmed business memory records were found/);

console.log("v324 business context source availability: PASS");

const crowded=__businessContextTest.deriveBusinessPriorities({
  market:{code:"BW",currency:"BWP"},
  finance:{cashPositionAvailable:false,cashPositionMinor:null,reconciliation:{unresolvedCount:1},receivables:{overdueMinor:100},payables:{due14dMinor:100}},
  compliance:{ruleCoverageStatus:"unknown",overdueCount:1},
  operations:{failedWorkflowCount:1,criticalPerformanceSignals:1},
  sales:{dormantQuotationCount:1},
  moneyIntelligence:{signals:[{key:"cash_buffer_scenario",detail:"Recorded scenario crosses buffer"},{key:"payable_cover_shortfall_14d",detail:"Recorded supplier shortfall"}]}
});
assert.deepEqual(crowded.map(item=>item.key),["reconciliation_exception","overdue_receivables","overdue_compliance","failed_workflows","cash_buffer_scenario","payable_cover_shortfall_14d"],"six highest-severity priorities must survive truncation in stable order");
assert.ok(crowded.every(item=>item.severity==="high"&&item.executionAllowed===false&&item.humanReviewRequired===true));
console.log("owner radar priority ordering: PASS");
