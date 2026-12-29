import {test} from "node:test";
import assert from "node:assert/strict";
import {dockActivationFailure,dockActivationStep,hostedDocumentProfileArgs,readDockActivationFailure,prepareThenUploadHostedDocument} from "../scripts/dock-hosted-document-activation.mjs";
import {runDocumentWindowLifecycle} from "../scripts/run-dock-document-browser-window.mjs";

test("offline and active document profiles use the same exact flags, with Access only on workspace",()=>{
 const suffix="a".repeat(32),deadline=1234567890123,issuer="https://offline.cloudflareaccess.com",aud="b".repeat(64);
 const base=role=>["scripts/build-dock-staging-research-config.py",role,suffix];
 const flags=["--document-exports","--hosted-document-browser","--document-window-deadline",String(deadline)];
 assert.deepEqual(hostedDocumentProfileArgs("backend",suffix,deadline,issuer,aud),[...base("backend"),...flags]);
 assert.deepEqual(hostedDocumentProfileArgs("workspace",suffix,deadline,issuer,aud),
  [...base("workspace"),"--access-team-origin",issuer,"--access-audience",aud,...flags]);
 assert.throws(()=>hostedDocumentProfileArgs("production",suffix,deadline,issuer,aud),/profile_role_invalid/);
});

test("diagnostics preserve only the known role, step, exit status and bounded numeric provider codes",async()=>{
 const raw=Object.assign(Error("private secret path /tmp/token"),{
  stdout:"key=SECRET [code: 10023] [code: 10023] [code: 1234] [code: 123456] [code: 5678]",
  stderr:Buffer.from("secret email@example.invalid [code: 999] [code: 1234567]"),
  status:1, path:"private-path", spawnargs:["--secrets-file","private-config"],code:"private-code"
 });
 const error=dockActivationFailure("backend","version_upload",raw,true);
 assert.equal(error.message,"document_window_activation_failed");
 assert.deepEqual(readDockActivationFailure(error),{role:"backend",step:"version_upload",reason:"exit_status",exitStatus:1,providerCodes:[10023,1234,123456]});
 assert.doesNotMatch(JSON.stringify(readDockActivationFailure(error)),/SECRET|@|\/tmp|private|secrets-file/);
 assert.equal(readDockActivationFailure({...error,activation:{role:"backend",step:"version_upload",secret:"PRIVATE"}}),undefined);
 assert.deepEqual(readDockActivationFailure(dockActivationFailure("workspace","profile_build",raw,true)),{role:"workspace",step:"profile_build",reason:"exit_status",exitStatus:1});
 for(const [code,reason] of [["ETIMEDOUT","timeout"],["ENOBUFS","output_limit"],["ENOENT","execution_error"]]){
  await assert.rejects(dockActivationStep("workspace","version_deploy",()=>{throw Object.assign(Error("secret"),{code})},{command:true}),
   error=>{assert.deepEqual(readDockActivationFailure(error),{role:"workspace",step:"version_deploy",reason});return true});
 }
 assert.throws(()=>dockActivationFailure("private-role","version_upload",raw,true),/diagnostic_invalid/);
 assert.throws(()=>dockActivationFailure("backend","private-step",raw,true),/diagnostic_invalid/);
});

test("every activation failure is redacted, skips seeding and preserves rollback and cleanup verification",async()=>{
 for(const [role,step] of [["backend","profile_build"],["workspace","profile_write"],["backend","main_before_upload"],
  ["backend","version_upload"],["workspace","version_readback"],["workspace","main_before_deploy"],["workspace","version_deploy"]]){
  const events=[],calls=[];
  const error=dockActivationFailure(role,step,Error("secret=PRIVATE"),false);
  await assert.rejects(runDocumentWindowLifecycle({
   deadline:Date.now()+600000,assertMain:async()=>{},activate:async()=>{throw error},
   restore:async roles=>calls.push(roles.join(",")),verifyActive:async()=>assert.fail("active readback"),
   verifyRestored:async()=>calls.push("rollback_readback"),verifyAuthCleanup:async()=>calls.push("auth_readback"),
   control:async()=>assert.fail("fixture control invoked"),storage:{verifyEmpty:async()=>calls.push("export_readback")},
   wait:async()=>assert.fail("browser opened"),report:event=>events.push(event)
  }),/document_window_activation_failed/);
  assert.deepEqual(events,[{phase:"document_window_primary_failure",stage:"activation",activation:{role,step,reason:"step_failed"}}]);
  assert.deepEqual(calls,["export_readback","backend","workspace,backend","rollback_readback","export_readback","auth_readback"]);
  assert.doesNotMatch(JSON.stringify(events),/PRIVATE|secret=/);
 }
});

test("both hosted profiles must prepare successfully before any upload; no retry after a failed upload",async()=>{
 const calls=[];
 const prepare=async role=>{calls.push("prepare:"+role);if(role==="workspace")throw Error("profile failed");return role};
 const upload=async role=>calls.push("upload:"+role);
 await assert.rejects(prepareThenUploadHostedDocument({prepare,upload}),/profile failed/);
 assert.deepEqual(calls,["prepare:backend","prepare:workspace"]);
 calls.length=0;
 await assert.rejects(prepareThenUploadHostedDocument({
  prepare:async role=>{calls.push("prepare:"+role);return role},
  upload:async (role,profile)=>{assert.equal(role,profile);calls.push("upload:"+role);throw Error("upload failed")}
 }),/upload failed/);
 assert.deepEqual(calls,["prepare:backend","prepare:workspace","upload:backend"]);
});
