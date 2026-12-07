import test from "node:test";
import assert from "node:assert/strict";
import {preparePayeStagingMigration} from "../scripts/prepare-paye-staging-migration.mjs";
const stagingDatabaseId="20c0d37e-552e-438f-a56d-3f12c27d38e2";
const expectedStagingName="bw-compliance-os-regulatory-staging";
const productionDatabaseId="8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce";
const required=["tenants","users","memberships","audit_events","audit_chain_state","regulatory_rules","compliance_obligations","obligation_evidence_requirements"];
function fixture({names=required,remoteId=stagingDatabaseId,remoteName=expectedStagingName}={}){
 let calls=0;
 const fetchImpl=async(url,options)=>{
  calls++;
  const query=url.endsWith("/query");
  assert.equal(options.redirect,"error");
  if(query){assert.equal(options.method,"POST");assert.match(JSON.parse(options.body).sql,/^SELECT name FROM sqlite_schema/);}
  return {ok:true,json:async()=>({success:true,result:query?[{success:true,results:names.map(name=>({name}))}]:{uuid:remoteId,name:remoteName}})};
 };
 return {options:{token:"synthetic",accountId:"a".repeat(32),stagingDatabaseId,productionDatabaseId,expectedStagingName,fetchImpl},calls:()=>calls};
}
test("only exact isolated staging identity produces one staging binding",async()=>{
 const f=fixture(); const config=await preparePayeStagingMigration(f.options);
 assert.deepEqual(config.d1_databases,[{binding:"STAGING_DB",database_id:stagingDatabaseId,database_name:expectedStagingName}]);
 assert.equal(f.calls(),2);
});
test("production and unknown target rejected before any network request",async()=>{
 for(const change of [{stagingDatabaseId:productionDatabaseId},{productionDatabaseId:stagingDatabaseId},{expectedStagingName:"production"}]){
 const f=fixture();await assert.rejects(preparePayeStagingMigration({...f.options,...change}),/target_refused/);assert.equal(f.calls(),0);
 }
});
test("remote identity mismatch refuses catalog query",async()=>{
 const f=fixture({remoteName:"unexpected"});await assert.rejects(preparePayeStagingMigration(f.options),/identity_mismatch/);assert.equal(f.calls(),1);
});
test("missing prerequisite and previously applied migration refuse writes",async()=>{
 for(const names of [required.slice(1),[...required,"paye_payment_month_confirmations"]]){
 const f=fixture({names});await assert.rejects(preparePayeStagingMigration(f.options),/schema_missing_or_migration_already_present/);
 }
});
