import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import test from "node:test";
import {buildDockQaManifest,buildEmployeeQaManifest} from "../scripts/phase0-qa-manifest.mjs";
const sha="00d94c05ed1f7de0817833c8f478d817f2c75668",workspace="505956c3-5bb1-4094-9031-b8f716774601",backend="ddb3ecaa-6eeb-408c-8a6d-2f3d0fa36a9c";
const source={repository:"adinosassist-stack/botswana-compliance-platform",githubSha:sha,expectedMainSha:sha,githubRef:"refs/heads/main"};
const digest=p=>createHash("sha256").update(readFileSync(new URL("../"+p,import.meta.url))).digest("hex");
test("Dock manifest binds source, mode, authorization, rollback pins and cleanup",()=>{const m=buildDockQaManifest({...source,mode:"qualify-d1-fixture",authorization:"QUALIFY_DOCK_STAGING_D1_FIXTURE",workspacePin:workspace,backendPin:backend,enablePrivateVoice:false});assert.equal(m.sourceSha,sha);assert.equal(m.protectedEnvironment,"general-ai-private-staging");assert.equal(m.operationRiskClass,"B");assert.equal(m.independentApprovalRequired,true);assert.deepEqual(m.workerPins,{workspace,backend});assert.equal(m.fixtureCleanupRequired,true);assert.equal(m.privateVoiceEnabled,false);assert.equal(m.productionChanges,false)});
test("Dock manifest rejects stale SHA, wrong authorization and missing pins",()=>{assert.throws(()=>buildDockQaManifest({...source,githubSha:"1".repeat(40),mode:"qualify-d1-fixture",authorization:"QUALIFY_DOCK_STAGING_D1_FIXTURE",workspacePin:workspace,backendPin:backend}),/main_sha_mismatch/);assert.throws(()=>buildDockQaManifest({...source,mode:"qualify-d1-fixture",authorization:"PREFLIGHT_ONLY",workspacePin:workspace,backendPin:backend}),/dock_mode_authorization_mismatch/);assert.throws(()=>buildDockQaManifest({...source,mode:"qualify-d1-fixture",authorization:"QUALIFY_DOCK_STAGING_D1_FIXTURE",workspacePin:"",backendPin:backend}),/workspace_rollback_pin_invalid/)});
test("Employee manifest validates both schema digests before protected owner-daily approval",()=>{const m=buildEmployeeQaManifest({...source,authorization:"DEPLOY_PRIVATE_EMPLOYEE_BROWSER_FIXTURE_RUNNER",includeOwnerDaily:true,includeReporting:true,expectedDailySchemaSha256:digest("cloudflare/migrations/20261209_employee_daily_cash_reports.sql"),expectedOwnerAuthSchemaSha256:digest("cloudflare/staging/employee-owner-authentication-CANDIDATE.sql"),reviewedBrowserApplicationVersion:"6237ca05-96ce-44a6-9152-8f57524c6dd6",reviewedBrowserRunnerVersion:"72c00944-e24a-4a4e-8f72-0103edee9ca7"});assert.equal(m.independentApprovalRequired,true);assert.equal(m.preflightRiskClass,"A");assert.equal(m.operationRiskClass,"B");assert.equal(m.includeOwnerDaily,true);assert.equal(m.schemaDigests.dailyReports,digest("cloudflare/migrations/20261209_employee_daily_cash_reports.sql"));assert.equal(m.schemaDigests.ownerAuth,digest("cloudflare/staging/employee-owner-authentication-CANDIDATE.sql"));assert.equal(m.providerCallsExpected,false)});
test("Employee manifest rejects malformed/stale digests and incompatible owner mode",()=>{const base={...source,authorization:"DEPLOY_PRIVATE_EMPLOYEE_BROWSER_STAGING",includeOwnerDaily:true,includeReporting:true,expectedDailySchemaSha256:digest("cloudflare/migrations/20261209_employee_daily_cash_reports.sql"),expectedOwnerAuthSchemaSha256:digest("cloudflare/staging/employee-owner-authentication-CANDIDATE.sql"),reviewedBrowserApplicationVersion:"6237ca05-96ce-44a6-9152-8f57524c6dd6",reviewedBrowserRunnerVersion:"72c00944-e24a-4a4e-8f72-0103edee9ca7"};assert.throws(()=>buildEmployeeQaManifest({...base,expectedDailySchemaSha256:"bad"}),/daily_schema_digest_format/);assert.throws(()=>buildEmployeeQaManifest({...base,expectedOwnerAuthSchemaSha256:"a".repeat(64)}),/owner_auth_schema_digest_mismatch/);assert.throws(()=>buildEmployeeQaManifest({...base,includeOwnerDaily:false}),/owner_daily_flag_required/);assert.throws(()=>buildEmployeeQaManifest({...base,authorization:"DO_NOT_RUN"}),/owner_daily_authorization_mismatch/)});
test("read-only Employee manifest contains no credential material",()=>{const m=buildEmployeeQaManifest({...source,authorization:"DO_NOT_RUN",includeOwnerDaily:false,includeReporting:false,reviewedBrowserApplicationVersion:"6237ca05-96ce-44a6-9152-8f57524c6dd6",reviewedBrowserRunnerVersion:"72c00944-e24a-4a4e-8f72-0103edee9ca7"});const json=JSON.stringify(m);assert.equal(m.independentApprovalRequired,false);assert.equal(m.credentialValuesIncluded,false);assert.doesNotMatch(json,/password|token|cookie|secret|@example\.test/i)});

 test("Hosted document browser manifest requires exact authorization and pins, disables voice, and caps reservation",()=>{const i={...source,mode:"rehearse-hosted-document-browser",authorization:"REHEARSE_PRIVATE_HOSTED_DOCUMENT_BROWSER_STAGING_ONLY",workspacePin:workspace,backendPin:backend,documentTesterSlot:"2"};const m=buildDockQaManifest(i);assert.equal(m.maxProviderRequests,2);assert.equal(m.budgetReservationMicroUsd,200000);assert.equal(m.maximumWindowMinutes,10);assert.equal(m.documentTesterSlot,"2");for(const slot of [undefined,"","none","0","6","01","1,2",2])assert.throws(()=>buildDockQaManifest({...i,documentTesterSlot:slot}),/document_browser_tester_slot_invalid/);assert.equal(m.fixtureCleanupRequired,true);assert.equal(m.independentApprovalRequired,true);assert.equal(m.productionChanges,false);for(const patch of [{enablePrivateVoice:true},{chatOnly:true}])assert.throws(()=>buildDockQaManifest({...i,...patch}),/document_browser_mode_flags_invalid/);assert.throws(()=>buildDockQaManifest({...i,backendPin:""}),/backend_rollback_pin_invalid/)});

test('timed Dock voice approval binds both pins and discloses scope before approval',()=>{
 const i={...source,mode:'deploy-private-dock',authorization:'DEPLOY_DOCK_PRIVATE_STAGING',
   workspacePin:workspace,backendPin:backend,enablePrivateVoice:true};
 const m=buildDockQaManifest(i);
 const native=buildDockQaManifest({...i,release735Voice:true});
 assert.equal(native.nativeFixtureControl,true);
 assert.equal(native.sealedCandidate,"efff98eaeaff7d517cfe2aac60ae974774663344");
 assert.throws(()=>buildDockQaManifest({...i,release735Voice:true,enablePrivateVoice:false}),/release_735_voice_requires_private_voice/);
 assert.equal(m.privateVoiceEnabled,true);
 assert.equal(m.maximumWindowMinutes,5);
 assert.equal(m.physicalAndroidConfirmationRequired,true);
 assert.equal(m.fixtureCleanupRequired,true);
 assert.equal(m.productionChanges,false);
 assert.throws(()=>buildDockQaManifest({...i,chatOnly:true}),/dock_voice_mode_flags_invalid/);
 assert.throws(()=>buildDockQaManifest({...i,mode:'rehearse-research',authorization:'REHEARSE_DOCK_STAGING_RESEARCH'}),/dock_voice_mode_flags_invalid/);
});
test("compatible storage needs its separate hosted-document authorization",()=>{
 const authorization="REHEARSE_PRIVATE_HOSTED_COMPATIBLE_DOCUMENT_BROWSER_STAGING_ONLY";
 const input={...source,mode:"rehearse-hosted-document-browser",authorization,workspacePin:workspace,backendPin:backend,documentTesterSlot:"2"};
 assert.equal(buildDockQaManifest(input).documentStorage,"compatible");
 assert.equal(buildDockQaManifest({...input,authorization:"REHEARSE_PRIVATE_HOSTED_DOCUMENT_BROWSER_STAGING_ONLY"}).documentStorage,"legacy");
 assert.throws(()=>buildDockQaManifest({...input,mode:"rehearse-research"}),/dock_mode_authorization_mismatch/);
});

test("747 hosted rehearsal manifest is separately authorized, exact-pinned and capped",()=>{
 const i={...source,mode:"rehearse-hosted-document-browser",authorization:"REHEARSE_RELEASE_747_PRIVATE_HOSTED_DOCUMENT_BROWSER_STAGING_ONLY",workspacePin:workspace,backendPin:backend,documentTesterSlot:"1"};
 const m=buildDockQaManifest(i);
 assert.equal(m.sealedCandidate,"f521ac3d2707c34e490317c29a4de84957d17c29");
 assert.equal(m.derivedStagingAdapter,true);assert.equal(m.documentStorage,"compatible");
 assert.equal(m.budgetReservationMicroUsd,200000);assert.equal(m.maximumWindowMinutes,10);
 assert.equal(m.independentApprovalRequired,true);assert.equal(m.fixtureCleanupRequired,true);assert.equal(m.productionChanges,false);
 assert.throws(()=>buildDockQaManifest({...i,backendPin:"11111111-1111-1111-1111-111111111111"}),/release_747_rollback_pin_mismatch/);
 assert.throws(()=>buildDockQaManifest({...i,enablePrivateVoice:true}),/document_browser_mode_flags_invalid/);
 assert.throws(()=>buildDockQaManifest({...i,authorization:"AUTHORIZE_RELEASE_747_PROTECTED_STAGING_INTEGRATION_NO_DEPLOY"}),/dock_mode_authorization_mismatch/);
});


test("747 recovery bookmark diagnostic is separate, read-only, exact-pinned and protected",()=>{
 const i={...source,mode:"diagnose-release-747-bookmarks",authorization:"DIAGNOSE_RELEASE_747_DOCK_RECOVERY_BOOKMARKS_READ_ONLY",workspacePin:workspace,backendPin:backend,documentTesterSlot:"none"};
 const m=buildDockQaManifest(i);assert.equal(m.independentApprovalRequired,true);assert.equal(m.operationRiskClass,"A");assert.equal(m.providerCallsExpected,false);assert.equal(m.fixtureCleanupRequired,false);assert.equal(m.productionChanges,false);assert.equal(m.customerDataWrites,false);
 for(const patch of [{authorization:"PREFLIGHT_DOCK_STAGING_ACTIVATION"},{mode:"rehearse-hosted-document-browser"},{documentTesterSlot:"1"},{enablePrivateVoice:true},{chatOnly:true},{backendPin:"11111111-1111-4111-8111-111111111111"}])assert.throws(()=>buildDockQaManifest({...i,...patch}));
});
