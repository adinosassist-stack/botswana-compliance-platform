import test from "node:test";
import assert from "node:assert/strict";
import {calculateProjectFinancials as calc} from "../cloudflare/src/property-financial-calculation.js";
const base={contractMinor:100000,budgetMinor:70000,actualCostMinor:40000,openCommitmentMinor:20000,receivedMinor:30000};
test("computes committed cost, budget and contribution",()=>{const r=calc(base);assert.equal(r.forecastCommittedCostMinor,60000);assert.equal(r.budgetRemainingMinor,10000);assert.equal(r.forecastContributionMinor,40000);assert.equal(r.receivableBalanceMinor,70000);});
test("flags budget overrun",()=>{const r=calc({...base,actualCostMinor:80000});assert.equal(r.overBudget,true);assert.equal(r.budgetRemainingMinor,-30000);});
test("preserves customer credit rather than clamping",()=>assert.equal(calc({...base,receivedMinor:110000}).receivableBalanceMinor,-10000));
test("rejects invalid amounts and aggregate overflow",()=>{for(const actualCostMinor of [-1,1.5,NaN,"100"])assert.throws(()=>calc({...base,actualCostMinor}));assert.throws(()=>calc({...base,actualCostMinor:Number.MAX_SAFE_INTEGER}));});
