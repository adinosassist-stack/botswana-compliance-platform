import test from "node:test";
import assert from "node:assert/strict";
import {validateMaintenanceRequest as maintenance,evaluateHandoverChecklist as handover} from "../cloudflare/src/property-handover-validation.js";
test("accepts maintenance request with asset reference",()=>assert.equal(maintenance({assetId:"a",description:"Water leak",priority:"urgent"}).priority,"urgent"));
test("rejects unknown priority",()=>assert.throws(()=>maintenance({assetId:"a",description:"Leak",priority:"unknown"})));
const passed={id:"1",status:"passed",evidenceId:"e1"};
test("requires evidence for passed items",()=>assert.throws(()=>handover([{...passed,evidenceId:""}])));
test("failed and pending items block checklist completion",()=>assert.equal(handover([passed,{id:"2",status:"failed"},{id:"3",status:"pending"}]).open,2));
test("rejects empty and duplicate checklists",()=>{assert.throws(()=>handover([]));assert.throws(()=>handover([passed,passed]));assert.equal(handover([passed]).checklistComplete,true);});
