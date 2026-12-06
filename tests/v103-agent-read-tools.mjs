import assert from "node:assert/strict";
import fs from "node:fs";
import {execFileSync} from "node:child_process";
import {
  AGENT_READ_TOOLS_VERSION,
  buildAgentReadToolContext,
  executeAgentReadTool,
  __agentReadToolsTest
} from "../cloudflare/src/agent-read-tools.js";
import {
  buildSingleAgentOrchestration,
  verifyOrchestratedProposals
} from "../cloudflare/src/agent-orchestration.js";

assert.equal(AGENT_READ_TOOLS_VERSION,"2026-10-01.read-tools-v5");
assert.deepEqual(__agentReadToolsTest.TOOL_ACTIONS,[
  "business_health.read",
  "financial_position.read",
  "finance_data_quality.read",
  "finance_daily_inflows.read",
  "receivables_summary.read",
  "compliance_status.read",
  "daily_operations_summary.read"
]);

const calls=[];
let financeAccountCount=2,financeCashPosition=125000;
const DB={
  prepare(sql){
    return {
      bind(...bindings){
        calls.push({sql,bindings});
        return {
          async first(){
            if(sql.includes("FROM finance_accounts"))return {cash_position_minor:financeCashPosition,account_count:financeAccountCount};
            if(sql.includes("FROM finance_reconciliation_runs")&&sql.includes("reconciliation_count"))return {reconciliation_count:3,exception_count:1,exception_exposure_minor:5000,latest_reconciliation_at:"2026-09-20T09:00:00Z"};
            if(sql.includes("FROM finance_reconciliation_runs")&&sql.includes("run_count"))return {run_count:3,reconciled_count:2,exception_count:1,latest_run_at:"2026-09-20T09:00:00Z"};
            if(sql.includes("FROM finance_import_batches"))return {import_batch_count:4,completed_batch_count:4,failed_batch_count:0,imported_row_count:20,duplicate_row_count:2,latest_completed_at:"2026-09-20T08:00:00Z"};
            if(sql.includes("FROM finance_transactions")&&sql.includes("positive_inflow_minor"))return {positive_inflow_minor:45500,positive_inflow_count:3,outflow_minor:10000,outflow_count:1,customer_collection_minor:30000,customer_collection_transaction_count:2};
            if(sql.includes("WITH allocation_net AS")&&sql.includes("outstanding_invoice_count")&&!sql.includes("GROUP BY customer_id"))return {outstanding_invoice_count:2,outstanding_minor:50000,overdue_invoice_count:1,overdue_minor:20000,customer_count:2,overdue_customer_count:1};
            if(sql.includes("FROM finance_transactions")&&sql.includes("transaction_count"))return {transaction_count:20,missing_fingerprint_count:0,latest_transaction_at:"2026-09-20T08:00:00Z"};
            if(sql.includes("FROM performance_insights"))return {open_count:2,critical_count:1,warning_count:1,latest_signal_at:"2026-09-20T07:00:00Z"};
            if(sql.includes("FROM workflow_jobs"))return {pending_count:3,failed_count:1,next_due_at:"2026-09-21T09:00:00Z"};
            if(sql.includes("FROM compliance_obligations"))return {total_count:5,open_count:2,overdue_count:1,due_14d_count:1,next_due_at:"2026-09-22T09:00:00Z"};
            if(sql.includes("FROM daily_operations_summaries"))return {summary_date:"2026-09-20",generation_mode:"deterministic",metrics_json:JSON.stringify({coverage:0.9,revenue:10000,secretNarrative:"do not expose"}),created_at:"2026-09-20T08:00:00Z"};
            return {};
          },
          async all(){
            if(sql.includes("WITH allocation_net AS")&&sql.includes("GROUP BY customer_id"))return {results:[{customer_id:"c1",customer_name:"Customer One",outstanding_invoice_count:1,outstanding_minor:30000,overdue_invoice_count:0,overdue_minor:0,earliest_due_on:"2026-09-30"}]};
            if(sql.includes("WITH allocation_net AS")&&sql.includes("FROM open_invoices ORDER BY overdue"))return {results:[{id:"inv1",customer_id:"c1",customer_name:"Customer One",invoice_number:"INV-001",issued_on:"2026-09-01",due_on:"2026-09-30",total_minor:30000,allocated_minor:0,outstanding_minor:30000,overdue:0}]};
            if(sql.includes("SELECT id,title,due_at,status FROM compliance_obligations"))return {results:[
              {id:"ob-1",title:"Renew licence",due_at:"2026-09-22T09:00:00Z",status:"open"}
            ]};
            return {results:[]};
          }
        };
      }
    };
  }
};

const owner={tenant_id:"tenant-a",role:"owner"};
const reviewer={tenant_id:"tenant-a",role:"reviewer"};

const ownerContext=await buildAgentReadToolContext({env:{DB},auth:owner});
assert.equal(ownerContext.readOnly,true);
assert.equal(ownerContext.mutationAllowed,false);
assert.equal(ownerContext.toolCount,7);
assert.equal(ownerContext.tools.every(item=>item.readOnly===true),true);
assert.equal(ownerContext.tools.every(item=>item.mutationAllowed===false),true);
assert.ok(ownerContext.sourceRefs.includes("tool:financial_position"));
assert.ok(ownerContext.sourceRefs.includes("tool:daily_operations_summary"));

const reviewerContext=await buildAgentReadToolContext({env:{DB},auth:reviewer});
assert.equal(reviewerContext.toolCount,5);
const reviewerBusiness=reviewerContext.tools.find(item=>item.actionKey==="business_health.read");
const reviewerOps=reviewerContext.tools.find(item=>item.actionKey==="daily_operations_summary.read");
assert.equal(reviewerBusiness.allowed,false);
assert.equal(reviewerBusiness.error,"role_forbidden");
assert.equal(reviewerOps.allowed,false);
assert.equal(reviewerOps.error,"role_forbidden");
assert.equal(reviewerContext.sourceRefs.includes("tool:business_health"),false);
assert.equal(reviewerContext.sourceRefs.includes("tool:daily_operations_summary"),false);
assert.equal(reviewerContext.sourceRefs.includes("tool:financial_position"),true);
assert.equal(reviewerContext.sourceRefs.includes("tool:finance_daily_inflows"),true);
assert.equal(reviewerContext.sourceRefs.includes("tool:receivables_summary"),true);
assert.equal(reviewerContext.sourceRefs.includes("tool:compliance_status"),true);

const finance=await executeAgentReadTool("financial_position.read",{env:{DB},auth:reviewer});
assert.equal(finance.allowed,true);
assert.equal(finance.data.currency,"BWP");
assert.equal(finance.data.cashPositionMinor,125000);
assert.equal(finance.data.cashPositionAvailable,true);
assert.equal(finance.data.reconciliationExceptionCount,1);
financeAccountCount=0;financeCashPosition=0;
const noAccountFinance=await executeAgentReadTool("financial_position.read",{env:{DB},auth:reviewer});
assert.equal(noAccountFinance.allowed,true);
assert.equal(noAccountFinance.data.cashPositionAvailable,false);
assert.equal(noAccountFinance.data.cashPositionMinor,null);
assert.equal(noAccountFinance.data.activeAccountCount,0);
financeAccountCount=1;
const zeroBalanceFinance=await executeAgentReadTool("financial_position.read",{env:{DB},auth:reviewer});
assert.equal(zeroBalanceFinance.data.cashPositionAvailable,true);
assert.equal(zeroBalanceFinance.data.cashPositionMinor,0);
assert.equal(finance.data.receivablesOutstandingMinor,50000);
assert.equal(finance.data.receivablesOverdueMinor,20000);

const inflows=await executeAgentReadTool("finance_daily_inflows.read",{env:{DB},auth:owner});
assert.equal(inflows.allowed,true);
assert.equal(inflows.data.currency,"BWP");
assert.equal(inflows.data.positiveInflowMinor,45500);
assert.equal(inflows.data.positiveInflowCount,3);
assert.equal(inflows.data.customerCollectionClassificationAvailable,true);
assert.equal(inflows.data.customerCollectionMinor,30000);
assert.equal(inflows.data.unclassifiedPositiveInflowMinor,15500);
assert.match(inflows.data.qualification,/explicitly allocated to issued invoices/i);

const receivables=await executeAgentReadTool("receivables_summary.read",{env:{DB},auth:owner});
assert.equal(receivables.allowed,true);
assert.equal(receivables.data.outstandingMinor,50000);
assert.equal(receivables.data.overdueMinor,20000);
assert.equal(receivables.data.authority.estimated,false);
assert.equal(receivables.data.authority.transactionBackedCollections,true);

const ops=await executeAgentReadTool("daily_operations_summary.read",{env:{DB},auth:owner});
assert.equal(ops.allowed,true);
assert.equal(ops.data.narrativeExcluded,true);
assert.equal(ops.data.metrics.coverage,0.9);
assert.equal("secretNarrative" in ops.data.metrics,false);

const unsupported=await executeAgentReadTool("payment.execute",{env:{DB},auth:owner});
assert.equal(unsupported.allowed,false);
assert.equal(unsupported.error,"unsupported_read_tool");

assert.ok(calls.length>0);
assert.ok(calls.every(call=>call.bindings.includes("tenant-a")));
assert.ok(calls.every(call=>/^(?:SELECT|WITH)\b/i.test(call.sql.trim())),"read tools must issue read-only SELECT/CTE statements only");
assert.ok(calls.every(call=>!/(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/i.test(call.sql)),"read tools must never issue SQL mutations or DDL");

const orchestration=buildSingleAgentOrchestration({
  goal:"Review finance certainty",
  observation:{
    finance:{reconciliationExceptions:1,latestReconciliationAt:"2026-09-20T09:00:00Z"},
    operations:{},
    compliance:{},
    performance:{}
  },
  additionalSourceRefs:ownerContext.sourceRefs
});
assert.ok(orchestration.allowedSourceRefs.includes("tool:financial_position"));
assert.ok(orchestration.allowedSourceRefs.includes("tool:finance_data_quality"));
const verified=verifyOrchestratedProposals([{
  ordinal:1,title:"Review finance quality",reason:"One exception remains.",priority:"high",
  risk:"low",authority:"recommendation_only",executionPolicy:"not_executable_stage_1",
  sourceRefs:["tool:financial_position","invented:source"]
}],orchestration);
assert.deepEqual(verified.proposals[0].sourceRefs,["tool:financial_position"]);
assert.equal(verified.proposals[0].verification.grounded,false);
assert.equal(verified.proposals[0].verification.sourceRefsValidated,true);
assert.equal(verified.proposals[0].verification.droppedSourceRefCount,1);

const moduleSource=fs.readFileSync("cloudflare/src/agent-read-tools.js","utf8");
const coreSource=fs.readFileSync("cloudflare/src/agentic-core.js","utf8");
const businessContextSource=fs.readFileSync("cloudflare/src/business-context.js","utf8");
for(const path of ["cloudflare/src/agent-read-tools.js","cloudflare/src/agentic-core.js","cloudflare/src/agent-orchestration.js","cloudflare/src/business-context.js"]){
  execFileSync(process.execPath,["--check",path],{stdio:"pipe"});
}
assert.doesNotMatch(moduleSource,/\b(INSERT|UPDATE|DELETE|REPLACE)\s+(INTO|FROM|\w+)/i,"read-tool module must not contain mutating SQL");
assert.doesNotMatch(moduleSource,/\bfetch\s*\(/,"read tools must not call the network");
assert.match(moduleSource,/evaluateAgentAction/);
assert.match(moduleSource,/phase:"phase1"/);
assert.match(moduleSource,/narrativeExcluded:true/);
assert.match(moduleSource,/substr\(id,1,2\)<>'__'/);

assert.match(coreSource,/observeWorkspace\(env,tenantId,actorRole\)/);
assert.match(coreSource,/buildBusinessContext\(env,tenantId,\{actorRole\}\)/);
assert.match(
  businessContextSource,
  /if\(!allowed\)return frozen\(\{restricted:true,available:false,sourceStatus:frozen\(\{\}\)\}\)/,
  "canonical Business Context must fail closed before operations reads for non-management roles and explicitly mark the source unavailable"
);
assert.match(
  businessContextSource,
  /pendingWorkflowCount:workflowRead\.available\?Number\(workflow\?\.pending_count\|\|0\):null/,
  "failed workflow source reads must remain unknown instead of becoming a reassuring zero"
);
assert.match(
  businessContextSource,
  /failedWorkflowCount:workflowRead\.available\?Number\(workflow\?\.failed_count\|\|0\):null/,
  "failed operational counts must remain null until the authoritative source read succeeds"
);
assert.match(businessContextSource,/operationsContext\(env,tenantId,\{allowed:management\}\)/,"role scope must be passed into the canonical operations context");
assert.doesNotMatch(businessContextSource,/SELECT summary_date,generation_mode,metrics_json,narrative_json/,"canonical planning context must not read operations narrative");
assert.match(coreSource,/buildAgentReadToolContext\(\{env,auth\}\)/);
assert.match(coreSource,/additionalSourceRefs:readTools\.sourceRefs/);
assert.match(coreSource,/READ_TOOLS/);
assert.match(coreSource,/readToolMatch=path\.match/);
assert.match(coreSource,/executeAgentReadTool\(decodeURIComponent\(readToolMatch\[1\]\),\{env,auth\}\)/);
assert.match(coreSource,/readTools:\{enabled:true,readOnly:true,mutationAllowed:false,policyBound:true,roleScoped:true\}/);

console.log("v103 policy-bound agent read tools: PASS");
