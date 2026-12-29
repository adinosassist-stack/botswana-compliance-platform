import test from "node:test";
import assert from "node:assert/strict";
import * as domain from "../cloudflare/src/property-domain.js";
test("Property domain exposes ten pure operations",()=>{
 const names=["calculatePropertyEstimate","validatePropertySchedule","validateContractorAssignment","validateSiteDiary","validateMaterialDelivery","calculateProjectFinancials","validateFinishSelection","calculateVariation","validateMaintenanceRequest","evaluateHandoverChecklist"];
 assert.deepEqual(Object.keys(domain).sort(),names.sort());
 for(const name of names)assert.equal(typeof domain[name],"function");
});
