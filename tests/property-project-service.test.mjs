import test from "node:test";
import assert from "node:assert/strict";
import {createPropertyProject as create} from "../cloudflare/src/property-project-service.js";
const auth={tenant_id:"t1",user_id:"u1",role:"owner"};
const reference={tenantId:"foreign",quoteId:"q1",revision:2,totalMinor:100};
function fixture(){const calls=[];return {calls,repository:{readQuote:async(t,q)=>{calls.push([t,q]);return {tenant_id:t,id:q,kind:"quote",status:"issued",revision:2,total_minor:100}},readAcceptance:async(t,q,r)=>({tenant_id:t,quote_id:q,quote_revision:r,total_minor:100,status:"accepted"}),createWithAuditAtomically:async(x)=>{calls.push(x);return x}}}}
test("uses trusted tenant and actor",async()=>{const f=fixture();const result=await create({auth,reference,repository:f.repository});assert.deepEqual(f.calls[0],["t1","q1"]);assert.equal(result.tenantId,"t1");assert.equal(result.actorId,"u1")});
test("denies non-owner before storage",async()=>{const f=fixture();await assert.rejects(create({auth:{...auth,role:"employee"},reference,repository:f.repository}),/forbidden/);assert.equal(f.calls.length,0)});
test("does not swallow transaction failure",async()=>{const f=fixture();f.repository.createWithAuditAtomically=async()=>{throw Error("audit_failed")};await assert.rejects(create({auth,reference,repository:f.repository}),/audit_failed/)});
test("does not create without accepted quotation",async()=>{const f=fixture();f.repository.readAcceptance=async()=>null;await assert.rejects(create({auth,reference,repository:f.repository}));assert.equal(f.calls.length,1)});
