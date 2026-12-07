// Prepare only the additive migration against the independently identified staging D1.
import {writeFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {createStagingRegulatoryAttestor} from "./regulatory-staging-readonly-attestor.mjs";
export async function preparePayeStagingMigration(options){
 const {token,accountId,stagingDatabaseId,productionDatabaseId,expectedStagingName,fetchImpl=globalThis.fetch}=options;
 if(stagingDatabaseId?.toLowerCase()!=="20c0d37e-552e-438f-a56d-3f12c27d38e2"||expectedStagingName!=="bw-compliance-os-regulatory-staging"||productionDatabaseId?.toLowerCase()===stagingDatabaseId.toLowerCase())throw Error("paye_staging_target_refused");
 await createStagingRegulatoryAttestor({...options,fetchImpl}).verifyTarget();
 const sql="SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('tenants','users','memberships','audit_events','audit_chain_state','regulatory_rules','compliance_obligations','obligation_evidence_requirements','paye_payment_month_confirmations')";
 const response=await fetchImpl("https://api.cloudflare.com/client/v4/accounts/"+accountId+"/d1/database/"+stagingDatabaseId+"/query",{method:"POST",redirect:"error",signal:AbortSignal.timeout(20000),headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({sql,params:[]})});
 const data=await response.json(),batch=data?.result?.[0];
 if(!response.ok||data.success!==true||data.result.length!==1||batch?.success!==true||!Array.isArray(batch.results))throw Error("paye_staging_catalog_unavailable");
 const actual=batch.results.map(x=>x.name).sort();
 const expected=["tenants","users","memberships","audit_events","audit_chain_state","regulatory_rules","compliance_obligations","obligation_evidence_requirements"].sort();
 if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error("paye_staging_schema_missing_or_migration_already_present");
 return {name:"paye-staging-migration",account_id:accountId,compatibility_date:"2026-09-03",d1_databases:[{binding:"STAGING_DB",database_id:stagingDatabaseId,database_name:expectedStagingName}]};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
 const config=await preparePayeStagingMigration({token:process.env.CLOUDFLARE_API_TOKEN,accountId:process.env.CLOUDFLARE_ACCOUNT_ID,stagingDatabaseId:process.env.REGULATORY_STAGING_D1_ID,productionDatabaseId:process.env.PRODUCTION_D1_DATABASE_ID,expectedStagingName:process.env.REGULATORY_STAGING_D1_NAME});
 writeFileSync(process.argv[2],JSON.stringify(config),{mode:0o600,flag:"wx"});
 console.log("PAYE staging target and pre-migration catalog verified");
 }catch{console.error("PAYE_STAGING_MIGRATION_PRECHECK_REFUSED");process.exitCode=1;}
}
