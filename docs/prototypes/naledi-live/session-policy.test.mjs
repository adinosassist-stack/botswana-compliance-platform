import { test } from "node:test";
import assert from "node:assert/strict";
import { assessPrivateSession, NALEDI_INSTRUCTIONS } from "./session-policy.mjs";
const ready={enabled:true,authenticated:true,tenantId:"synthetic-tenant",userId:"synthetic-user",allowed:true,microphoneConsent:true,providerQualified:true,budgetReserved:true,syntheticOnly:true};
test("default disabled",()=>assert.deepEqual(assessPrivateSession(),{ok:false,reason:"disabled"}));
for(const [field,value,reason] of [["enabled",false,"disabled"],["enabled","true","disabled"],["authenticated",false,"unauthorized"],["tenantId"," ","unauthorized"],["userId",null,"unauthorized"],["allowed",false,"unauthorized"],["syntheticOnly",false,"synthetic_only"],["microphoneConsent",false,"consent_required"],["providerQualified",false,"provider_unqualified"],["budgetReserved",false,"budget_required"]]){
 test("denies "+field+"="+String(value),()=>assert.deepEqual(assessPrivateSession({...ready,[field]:value}),{ok:false,reason}));
}
test("qualified synthetic session has bounded duration and no recording",()=>assert.deepEqual(assessPrivateSession(ready),{ok:true,mode:"private_synthetic",recording:false,maxDurationSeconds:300}));
test("voice instructions preserve identity, language and governance",()=>{for(const term of ["Setswana","Setlish","English","Pula","AI","authorization"])assert.ok(NALEDI_INSTRUCTIONS.includes(term));});
