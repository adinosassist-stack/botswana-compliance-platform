import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {RELEASE_747_DOCUMENT_AUTH,RELEASE_747_CANDIDATE,RELEASE_747_PINS} from "./release-747-protected-staging-integration.mjs";
import {VOICE_WINDOW_MS} from "./run-dock-voice-window.mjs";
const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const SHA=/^[a-f0-9]{40}$/, DIGEST=/^[a-f0-9]{64}$/, UUID=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const REPOSITORY="adinosassist-stack/botswana-compliance-platform";
const DOCK_AUTH=Object.freeze({"rehearse-vendor":"REHEARSE_PRIVATE_VENDOR_STAGING_ONLY",preflight:"PREFLIGHT_ONLY","bootstrap-inert":"BOOTSTRAP_INERT_DOCK_STAGING","provision-inert-resources":"PROVISION_INERT_DOCK_STAGING","bootstrap-private-backend":"BOOTSTRAP_PRIVATE_DOCK_BACKEND","activation-preflight":"PREFLIGHT_DOCK_STAGING_ACTIVATION","diagnose-release-747-bookmarks":"DIAGNOSE_RELEASE_747_DOCK_RECOVERY_BOOKMARKS_READ_ONLY","qualify-d1-write":"QUALIFY_DOCK_STAGING_D1_WRITE","qualify-d1-fixture":"QUALIFY_DOCK_STAGING_D1_FIXTURE","rehearse-research":"REHEARSE_DOCK_STAGING_RESEARCH","rehearse-workers-ai":"REHEARSE_DOCK_WORKERS_AI","rehearse-workers-ai-reuse":"REHEARSE_DOCK_WORKERS_AI_REUSE","deploy-private-dock":"DEPLOY_DOCK_PRIVATE_STAGING","rehearse-hosted-document-browser":"REHEARSE_PRIVATE_HOSTED_DOCUMENT_BROWSER_STAGING_ONLY"});
export const COMPATIBLE_DOCUMENT_AUTH="REHEARSE_PRIVATE_HOSTED_COMPATIBLE_DOCUMENT_BROWSER_STAGING_ONLY";
const DOCK_PIN_REQUIRED=new Set(["rehearse-vendor","activation-preflight","diagnose-release-747-bookmarks","qualify-d1-write","qualify-d1-fixture","rehearse-research","rehearse-workers-ai","rehearse-workers-ai-reuse","deploy-private-dock","rehearse-hosted-document-browser"]);
const EMPLOYEE_AUTH=new Set(["DO_NOT_RUN","DEPLOY_PRIVATE_EMPLOYEE_CASH_STAGING","REDEPLOY_PRIVATE_EMPLOYEE_CASH_AND_TEST","TEST_EXISTING_PRIVATE_EMPLOYEE_OWNER_DAILY","DEPLOY_PRIVATE_EMPLOYEE_BROWSER_STAGING","DEPLOY_PRIVATE_EMPLOYEE_BROWSER_FIXTURE_RUNNER"]);
const OWNER_DAILY_MODES=new Set(["REDEPLOY_PRIVATE_EMPLOYEE_CASH_AND_TEST","TEST_EXISTING_PRIVATE_EMPLOYEE_OWNER_DAILY","DEPLOY_PRIVATE_EMPLOYEE_BROWSER_STAGING","DEPLOY_PRIVATE_EMPLOYEE_BROWSER_FIXTURE_RUNNER"]);
const OWNER_DAILY_REQUIRED=new Set(["TEST_EXISTING_PRIVATE_EMPLOYEE_OWNER_DAILY","DEPLOY_PRIVATE_EMPLOYEE_BROWSER_STAGING","DEPLOY_PRIVATE_EMPLOYEE_BROWSER_FIXTURE_RUNNER"]);
const bool=v=>v===true||v==="true"||v==="1";
function match(v,re,code){if(typeof v!=="string"||!re.test(v))throw new Error(code);return v}
function source(i){if(i.repository!==REPOSITORY)throw new Error("repository_mismatch");const sha=match(i.githubSha,SHA,"current_sha_invalid"),expected=match(i.expectedMainSha,SHA,"expected_main_sha_invalid");if(i.githubRef!=="refs/heads/main")throw new Error("main_branch_required");if(sha!==expected)throw new Error("main_sha_mismatch");return sha}
function fileDigest(p){return createHash("sha256").update(readFileSync(resolve(ROOT,p))).digest("hex")}
function checkedDigest(v,expected,code){match(v,DIGEST,code+"_format");if(v!==expected)throw new Error(code+"_mismatch");return v}
export function buildDockQaManifest(i={}){
 const sourceSha=source(i),mode=String(i.mode||""),authorization=String(i.authorization||"");
 if(DOCK_AUTH[mode]!==authorization&&!(mode==="rehearse-hosted-document-browser"&&[COMPATIBLE_DOCUMENT_AUTH,RELEASE_747_DOCUMENT_AUTH].includes(authorization)))throw new Error("dock_mode_authorization_mismatch");
 if(mode==="rehearse-hosted-document-browser"&&(bool(i.enablePrivateVoice)||bool(i.chatOnly)))throw new Error("document_browser_mode_flags_invalid");
 if(mode==="diagnose-release-747-bookmarks"&&(bool(i.enablePrivateVoice)||bool(i.chatOnly)||bool(i.release735Voice)||(i.documentTesterSlot&&i.documentTesterSlot!=="none")))throw Error("bookmark_diagnostic_mode_flags_invalid");
 if(mode==="rehearse-vendor"&&bool(i.chatOnly))throw new Error("vendor_mode_flags_invalid");
 const privateVoiceEnabled=bool(i.enablePrivateVoice),release735Voice=bool(i.release735Voice);
 if(release735Voice&&!privateVoiceEnabled)throw new Error("release_735_voice_requires_private_voice");
 if(privateVoiceEnabled&&(mode!=="deploy-private-dock"||bool(i.chatOnly)))throw new Error("dock_voice_mode_flags_invalid");
 const documentTesterSlot=mode==="rehearse-hosted-document-browser"?match(i.documentTesterSlot,/^[1-5]$/,"document_browser_tester_slot_invalid"):null;
 let workerPins=null;
 if(DOCK_PIN_REQUIRED.has(mode))workerPins={workspace:match(i.workspacePin,UUID,"workspace_rollback_pin_invalid"),backend:match(i.backendPin,UUID,"backend_rollback_pin_invalid")};
 else if(i.workspacePin||i.backendPin)workerPins={workspace:i.workspacePin?match(i.workspacePin,UUID,"workspace_rollback_pin_invalid"):null,backend:i.backendPin?match(i.backendPin,UUID,"backend_rollback_pin_invalid"):null};
 if((authorization===RELEASE_747_DOCUMENT_AUTH||mode==="diagnose-release-747-bookmarks")&&(workerPins.workspace!==RELEASE_747_PINS.workspace||workerPins.backend!==RELEASE_747_PINS.backend))throw Error("release_747_rollback_pin_mismatch");
 const providerCallsExpected=new Set(["rehearse-research","rehearse-workers-ai","rehearse-workers-ai-reuse","deploy-private-dock","rehearse-hosted-document-browser"]).has(mode);
 const fixtureCleanupRequired=new Set(["rehearse-vendor","qualify-d1-fixture","rehearse-research","rehearse-workers-ai","rehearse-workers-ai-reuse","deploy-private-dock","rehearse-hosted-document-browser"]).has(mode);
 return Object.freeze({schemaVersion:1,workflow:"dock-protected-staging-bootstrap",sourceSha,mode,authorization,protectedEnvironment:"general-ai-private-staging",preflightRiskClass:"A",operationRiskClass:mode==="preflight"?"none":mode==="diagnose-release-747-bookmarks"?"A":"B",independentApprovalRequired:mode!=="preflight",workerPins,providerCallsExpected,privateVoiceEnabled,...(mode==="rehearse-vendor"?{maximumWindowMinutes:5}:{}),...(privateVoiceEnabled?{maximumWindowMinutes:VOICE_WINDOW_MS/60000,physicalAndroidConfirmationRequired:true}:{}),...(release735Voice?{sealedCandidate:"efff98eaeaff7d517cfe2aac60ae974774663344",nativeFixtureControl:true}:{}),...(mode==="rehearse-hosted-document-browser"?{documentTesterSlot,documentStorage:[COMPATIBLE_DOCUMENT_AUTH,RELEASE_747_DOCUMENT_AUTH].includes(authorization)?"compatible":"legacy",...(authorization===RELEASE_747_DOCUMENT_AUTH?{sealedCandidate:RELEASE_747_CANDIDATE,derivedStagingAdapter:true}:{}),maximumWindowMinutes:10,maxProviderRequests:2,budgetReservationMicroUsd:200000}:{}),syntheticDataOnly:true,fixtureCleanupRequired,productionChanges:false,customerDataWrites:false,externalMessages:false,credentialValuesIncluded:false});
}
export function buildEmployeeQaManifest(i={}){
 const sourceSha=source(i),authorization=String(i.authorization||"");
 if(!EMPLOYEE_AUTH.has(authorization))throw new Error("employee_authorization_invalid");
 const includeOwnerDaily=bool(i.includeOwnerDaily),includeReporting=bool(i.includeReporting)||includeOwnerDaily;
 if(OWNER_DAILY_REQUIRED.has(authorization)&&!includeOwnerDaily)throw new Error("owner_daily_flag_required");
 if(includeOwnerDaily&&!OWNER_DAILY_MODES.has(authorization))throw new Error("owner_daily_authorization_mismatch");
 const workerPins={application:match(i.reviewedBrowserApplicationVersion,UUID,"employee_application_pin_invalid"),runner:match(i.reviewedBrowserRunnerVersion,UUID,"employee_runner_pin_invalid")};
 const schemaDigests={};
 if(includeOwnerDaily){
  schemaDigests.dailyReports=checkedDigest(i.expectedDailySchemaSha256,fileDigest("cloudflare/migrations/20261209_employee_daily_cash_reports.sql"),"daily_schema_digest");
  schemaDigests.ownerAuth=checkedDigest(i.expectedOwnerAuthSchemaSha256,fileDigest("cloudflare/staging/employee-owner-authentication-CANDIDATE.sql"),"owner_auth_schema_digest");
 }
 const operation=authorization!=="DO_NOT_RUN";
 const fixtureCleanupRequired=includeOwnerDaily||new Set(["TEST_EXISTING_PRIVATE_EMPLOYEE_OWNER_DAILY","DEPLOY_PRIVATE_EMPLOYEE_BROWSER_STAGING","DEPLOY_PRIVATE_EMPLOYEE_BROWSER_FIXTURE_RUNNER"]).has(authorization);
 return Object.freeze({schemaVersion:1,workflow:"employee-cash-private-staging-deploy",sourceSha,authorization,protectedEnvironment:"employee-self-service-staging-protected",preflightRiskClass:"A",operationRiskClass:operation?"B":"none",independentApprovalRequired:operation,workerPins,includeReporting,includeOwnerDaily,schemaDigests,providerCallsExpected:authorization==="DEPLOY_PRIVATE_EMPLOYEE_BROWSER_STAGING",syntheticDataOnly:true,fixtureCleanupRequired,productionChanges:false,customerDataWrites:false,externalMessages:false,credentialValuesIncluded:false});
}
export function manifestFromEnvironment(kind,env=process.env){
 const common={repository:env.GITHUB_REPOSITORY,githubSha:env.GITHUB_SHA,githubRef:env.GITHUB_REF,expectedMainSha:env.EXPECTED_SHA||env.EXPECTED_MAIN_SHA};
 if(kind==="dock")return buildDockQaManifest({...common,mode:env.MODE,authorization:env.AUTHORIZATION,workspacePin:env.WORKSPACE_PIN,backendPin:env.BACKEND_PIN,enablePrivateVoice:env.ENABLE_PRIVATE_VOICE,release735Voice:env.RELEASE_735_VOICE,chatOnly:env.CHAT_ONLY,documentTesterSlot:env.DOCK_DOCUMENT_TESTER_SLOT});
 if(kind==="employee")return buildEmployeeQaManifest({...common,authorization:env.RELEASE_MODE,includeReporting:env.INCLUDE_REPORTING,includeOwnerDaily:env.INCLUDE_OWNER_DAILY,expectedDailySchemaSha256:env.EXPECTED_DAILY_SCHEMA_SHA256,expectedOwnerAuthSchemaSha256:env.EXPECTED_OWNER_AUTH_SCHEMA_SHA256,reviewedBrowserApplicationVersion:env.REVIEWED_BROWSER_APPLICATION_VERSION,reviewedBrowserRunnerVersion:env.REVIEWED_BROWSER_RUNNER_VERSION});
 throw new Error("qa_manifest_kind_invalid");
}
function runCli(){const kind=process.argv[2],manifest=manifestFromEnvironment(kind),output=JSON.stringify(manifest,null,2);console.log(output);if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,"## Phase 0 "+kind+" staging manifest\n\n"+output+"\n")}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){try{runCli()}catch(e){console.error("Phase 0 staging preflight rejected: "+(e?.message||"validation_failed"));process.exitCode=1}}

