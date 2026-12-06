import assert from "node:assert/strict";
import {listBusinessMemory} from "../cloudflare/src/business-memory.js";
import {__businessContextTest} from "../cloudflare/src/business-context.js";

const emptyMemory=await listBusinessMemory({
  DB:{prepare(){return {bind(){return this},async all(){return {results:[]}}}}}
},"tenant-1");
assert.equal(emptyMemory.schemaReady,true);
assert.equal(emptyMemory.available,true,"a successful empty memory read is available");
assert.equal(emptyMemory.recordPresent,false,"an empty successful read means no active memory records");
assert.deepEqual(emptyMemory.items,[]);
assert.ok(Number.isFinite(Date.parse(emptyMemory.observedAt)));

const populatedMemory=await listBusinessMemory({
  DB:{prepare(){return {bind(){return this},async all(){return {results:[{
    id:"memory-1",namespace:"finance",memory_key:"minimum_cash_buffer_bwp",
    value_json:"25000",value_type:"number",confidence:1,
    created_at:"2026-12-01T00:00:00.000Z",updated_at:"2026-12-01T00:00:00.000Z"
  }]}}}}}
},"tenant-1");
assert.equal(populatedMemory.available,true);
assert.equal(populatedMemory.recordPresent,true);
assert.equal(populatedMemory.items[0].sourceKind,"owner_confirmed");
assert.equal(populatedMemory.items[0].value,25000);

const unavailableMemory=await listBusinessMemory({
  DB:{prepare(){return {bind(){return this},async all(){throw new Error("database unavailable")}}}}
},"tenant-1");
assert.equal(unavailableMemory.schemaReady,false);
assert.equal(unavailableMemory.available,false);
assert.equal(unavailableMemory.recordPresent,null,"failed reads must not be reported as an empty memory store");
assert.equal(unavailableMemory.reason,"read_unavailable");
assert.deepEqual(unavailableMemory.items,[]);

const noScope=await listBusinessMemory({},"tenant-1");
assert.equal(noScope.available,false);
assert.equal(noScope.recordPresent,null);

const emptyRead=await __businessContextTest.firstStatus({
  DB:{prepare(){return {bind(){return this},async first(){return null}}}}
},"SELECT state_json FROM app_state WHERE tenant_id=?",["tenant-1"]);
assert.equal(emptyRead.available,true);
assert.equal(emptyRead.row,null,"no app_state row is different from a failed read");

const failedRead=await __businessContextTest.firstStatus({
  DB:{prepare(){return {bind(){return this},async first(){throw new Error("database unavailable")}}}}
},"SELECT state_json FROM app_state WHERE tenant_id=?",["tenant-1"]);
assert.equal(failedRead.available,false);
assert.equal(failedRead.row,null);

const availability=__businessContextTest.ownerContextAvailability({
  tenantRead:{available:true,row:null,observedAt:"2026-12-06T10:00:00.000Z"},
  stateRead:failedRead,
  durableMemory:unavailableMemory,
  management:true
});
assert.equal(availability.tenantIdentity.available,true);
assert.equal(availability.tenantIdentity.recordPresent,false);
assert.equal(availability.ownerWorkspaceProfile.available,false);
assert.equal(availability.ownerWorkspaceProfile.recordPresent,null);
assert.equal(availability.businessMemory.available,false);
assert.equal(availability.businessMemory.recordPresent,null);

const emptyProfileState={activeCompanyId:"c1",companies:[{id:"c1",name:"Test SME"}]};
assert.equal(__businessContextTest.ownerWorkspaceProfilePresent(emptyProfileState),false);
assert.equal(__businessContextTest.ownerWorkspaceProfilePresent({
  activeCompanyId:"c1",companies:[{id:"c1",profile:{industry:"services"}}]
}),true);
const noProfileRecord=__businessContextTest.ownerContextAvailability({
  tenantRead:emptyRead,
  stateRead:{available:true,row:{state_json:JSON.stringify(emptyProfileState)},observedAt:"2026-12-06T10:00:00.000Z"},
  durableMemory:emptyMemory,
  management:true,
  ownerProfilePresent:__businessContextTest.ownerWorkspaceProfilePresent(emptyProfileState)
});
assert.equal(noProfileRecord.ownerWorkspaceProfile.available,true);
assert.equal(noProfileRecord.ownerWorkspaceProfile.recordPresent,false,"app_state may exist without an owner workspace profile");

const restricted=__businessContextTest.ownerContextAvailability({
  tenantRead:emptyRead,stateRead:emptyRead,durableMemory:{},management:false
});
assert.equal(restricted.ownerWorkspaceProfile.available,null);
assert.equal(restricted.ownerWorkspaceProfile.restricted,true);
assert.equal(restricted.businessMemory.available,null);
assert.equal(restricted.businessMemory.restricted,true);

console.log("v331 Business Brain owner-memory and workspace-profile availability: PASS");
