import assert from "node:assert/strict";
import fs from "node:fs";
import {__businessMemoryTest,handleBusinessMemoryRequest} from "../cloudflare/src/business-memory.js";
import {__moneyIntelligenceTest} from "../cloudflare/src/money-intelligence.js";
import {__businessContextTest} from "../cloudflare/src/business-context.js";

assert.equal(__businessMemoryTest.normalizeNamespace("finance"),"finance");
assert.equal(__businessMemoryTest.normalizeNamespace("people"),null);
assert.equal(__businessMemoryTest.normalizeKey("minimum.cash.buffer"),"minimum.cash.buffer");
assert.equal(__businessMemoryTest.normalizeKey("bank_account"),null);
assert.equal(__businessMemoryTest.encodeValue({currency:"BWP"}).ok,true);
assert.equal(__businessMemoryTest.encodeValue([1,2,3]).ok,false);

const rows=[
  {id:"1",posted_on:"2026-09-26",description:"Receipt",reference:"",amount_minor:1000000},
  {id:"2",posted_on:"2026-09-25",description:"Supplier",reference:"",amount_minor:-1500000},
  {id:"3",posted_on:"2026-09-10",description:"Rent",reference:"",amount_minor:-100000},
  {id:"5",posted_on:"2026-09-09",description:"Utilities",reference:"",amount_minor:-100000},
  {id:"4",posted_on:"2026-08-20",description:"Old supplier",reference:"",amount_minor:-400000}
];
const trend=__moneyIntelligenceTest.summarizeTransactions(rows,"2026-09-26");
assert.equal(trend.current30.inflow,1000000);
assert.equal(trend.current30.outflow,1700000);
assert.equal(trend.prior30.outflow,400000);
assert.equal(trend.largeDebits.length,1);
const assumptions=__moneyIntelligenceTest.assumptionMetrics({cashPositionMinor:9000000,memory:{assumptions:{monthlyCashOutflowsBwp:60000,minimumCashBufferBwp:25000}}});
assert.equal(assumptions.estimatedRunwayDays,45);
assert.equal(assumptions.safeDiscretionaryMinor,6500000);
assert.equal(assumptions.authoritative,false);

const moneySource=fs.readFileSync("cloudflare/src/money-intelligence.js","utf8");
assert.match(moneySource,/current_debit_count/);
assert.match(moneySource,/ABS\(amount_minor\)>=\?/);
assert.doesNotMatch(moneySource,/ORDER BY posted_on DESC,id DESC LIMIT 1000/);

const migration=fs.readFileSync("cloudflare/migrations/057_v157_business_memory_money_intelligence.sql","utf8");
for(const contract of ["business_memory_items","business_memory_events","owner_confirmed","uq_business_memory_active_key","trg_business_memory_source_immutable"])assert.ok(migration.includes(contract));
const context=fs.readFileSync("cloudflare/src/business-context.js","utf8");
assert.match(context,/buildMoneyIntelligence/);
assert.match(context,/listBusinessMemory/);
assert.match(context,/moneyIntelligence/);
assert.match(context,/durableMemory/);
const merged=__businessContextTest.mergeConfirmedMemory(
  {assumptions:{monthlyCashOutflowsBwp:10000,minimumCashBufferBwp:5000}},
  {items:[
    {namespace:"finance",key:"monthly_outflows_bwp",value:60000},
    {namespace:"finance",key:"minimum_cash_buffer_bwp",value:25000}
  ]}
);
assert.equal(merged.assumptions.monthlyCashOutflowsBwp,60000);
assert.equal(merged.assumptions.minimumCashBufferBwp,25000);
assert.equal(merged.durableMemoryApplied,true);

const worker=fs.readFileSync("cloudflare/src/worker.js","utf8");
assert.match(worker,/handleBusinessMemoryRequest/);
const memorySource=fs.readFileSync("cloudflare/src/business-memory.js","utf8");
assert.match(memorySource,/owner_required/);
assert.match(memorySource,/BUSINESS_MEMORY_CONFIRMED/);
assert.match(memorySource,/BUSINESS_MEMORY_REMOVED/);
assert.match(worker,/const EXPECTED_SCHEMA_DELTA="046_v80_agentic_outcomes\.sql";/);
const agentic=fs.readFileSync("cloudflare/src/agentic-entry.js","utf8");
assert.match(agentic,/072_paye_payment_month_confirmations\.sql/);
const profile=JSON.parse(fs.readFileSync("RELEASE_PROFILE.json","utf8"));
assert.equal(profile.latest_cloudflare_migration,"072_paye_payment_month_confirmations.sql");
assert.equal(profile.business_memory_v157,true);
assert.equal(profile.money_intelligence_v157,true);
console.log("v157 Business Memory + Money Intelligence checks passed");

// Reject malformed revision tokens before touching storage; managers cannot write.
for(const [role,expectedItemId,status,error] of [['owner',{},400,'invalid_expected_memory_item'],['owner','short',400,'invalid_expected_memory_item'],['manager',null,403,'owner_required']]){
 const response=await handleBusinessMemoryRequest({request:{method:'POST'},url:new URL('https://fixture/api/business-memory'),env:{},auth:{role,tenant_id:'tenant-a',user_id:'user-a'},json:(body,status)=>({body,status}),readJson:async()=>({namespace:'business',key:'goal',value:'test',expectedItemId}),roleAllowed:(actor,...roles)=>roles.includes(actor.role)});
 assert.equal(response.status,status);assert.equal(response.body.error,error);
}
assert.match(memorySource,/value:body\?\.value,id,expectedItemId/);
assert.match(memorySource,/business_memory_changed"\?409/);
