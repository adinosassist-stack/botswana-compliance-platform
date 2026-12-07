import assert from "node:assert/strict";
import {delegatedAuthoritySchemaReady,V81_SCHEMA_DELTA} from "../cloudflare/src/agentic-entry.js";

assert.equal(V81_SCHEMA_DELTA,"072_paye_payment_month_confirmations.sql");

function db({missingClaims=false,missingScheduledFor=false,missingOccurrenceIndex=false,missingSchedulerIndex=false,missingRegistry=false,missingMemory=false,missingProperty=false,missingPropertyV175=false,missingPropertyV176=false,missingPropertyV179=false,missingJitV217=false,missingBusinessGoalObserver=false,missingLedger=false}={}){
  return {
    prepare(sql){
      return {
        async first(){
          if(missingLedger&&sql.includes("WITH required(type,name)"))return null;
          if(missingClaims&&sql.includes("agent_observation_claims"))throw new Error("no such table: agent_observation_claims");
          if(missingRegistry&&sql.includes("agent_registry"))throw new Error("no such table: agent_registry");
          if(missingMemory&&(sql.includes("business_memory_items")||sql.includes("business_memory_events")))throw new Error("no such table: business_memory_items");
          if(missingProperty&&(sql.includes("property_assets")||sql.includes("property_professional_valuations")))throw new Error("no such table: property_assets");
          if(missingPropertyV175&&(sql.includes("property_valuation_evidence_links")||sql.includes("property_operating_snapshots")))throw new Error("no such table: property_operating_snapshots");
          if(missingPropertyV176&&(sql.includes("property_valuation_service_requests")||sql.includes("property_valuation_service_events")))throw new Error("no such table: property_valuation_service_requests");
          if(missingPropertyV179&&sql.includes("professional_credential_events"))throw new Error("no such table: professional_credential_events");
          if(missingJitV217&&sql.includes("agent_jit_execution_permits"))throw new Error("no such table: agent_jit_execution_permits");
          if(missingScheduledFor&&sql.includes("SELECT scheduled_for FROM agent_observation_checkpoints"))throw new Error("no such column: scheduled_for");
          if(sql.includes("uq_agent_observation_checkpoint_occurrence"))return missingOccurrenceIndex?null:{ok:1};
          if(sql.includes("agent_persistent_tasks_scheduler_due"))return missingSchedulerIndex?null:{ok:1};
          if(sql.includes("SYS-BIZ-OBS-001"))return missingBusinessGoalObserver?null:{ok:1};
          return {ok:1};
        }
      };
    }
  };
}

assert.equal(await delegatedAuthoritySchemaReady({DB:db()}),true);
assert.equal(await delegatedAuthoritySchemaReady({DB:db({missingClaims:true})}),false,"migration 053 claims table is required");
assert.equal(await delegatedAuthoritySchemaReady({DB:db({missingScheduledFor:true})}),false,"migration 054 scheduled_for column is required");
assert.equal(await delegatedAuthoritySchemaReady({DB:db({missingOccurrenceIndex:true})}),false,"migration 054 occurrence index is required");
assert.equal(await delegatedAuthoritySchemaReady({DB:db({missingSchedulerIndex:true})}),false,"migration 055 scheduler index is required");
assert.equal(await delegatedAuthoritySchemaReady({DB:db({missingRegistry:true})}),false,"migration 056 canonical agent registry is required");
assert.equal(await delegatedAuthoritySchemaReady({DB:db({missingMemory:true})}),false,"migration 057 business memory tables are required");
assert.equal(await delegatedAuthoritySchemaReady({DB:db({missingProperty:true})}),false,"migration 059 property portfolio tables are required");
assert.equal(await delegatedAuthoritySchemaReady({DB:db({missingPropertyV175:true})}),false,"migration 060 property evidence and operating history tables are required");
assert.equal(await delegatedAuthoritySchemaReady({DB:db({missingPropertyV176:true})}),false,"migration 061 property valuation service tables are required");
assert.equal(await delegatedAuthoritySchemaReady({DB:db({missingPropertyV179:true})}),false,"migration 063 professional credential ledger is required");
assert.equal(await delegatedAuthoritySchemaReady({DB:db({missingJitV217:true})}),false,"migration 064 JIT execution permit table is required");
assert.equal(await delegatedAuthoritySchemaReady({DB:db({missingBusinessGoalObserver:true})}),false,"migration 065 business-goal observer identity is required");
assert.equal(await delegatedAuthoritySchemaReady({DB:db({missingLedger:true})}),false,"migration 068 ledger guards are required");
assert.equal(await delegatedAuthoritySchemaReady({}),false);

console.log("v152 agentic readiness migration-tip integrity passed");
