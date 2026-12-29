// Default-off, exact synthetic voice fixture lifecycle through the isolated Worker binding.
import {createAccessProtectedGateway} from "../../server/quotation-commercial-staging-gateway.mjs";
import {VOICE_CONTROL_RESULT_HEADER,VOICE_CONTROL_MUTATION_CODES} from "../../server/dock-voice-control-results.mjs";
import {createDockFixtureAdapter} from "./general-ai-dock-fixture-adapter.js";
export const VOICE_WINDOW_CONTROL_PATH="/dock-staging/voice-window-control";
const origin="https://dock-staging.thebedesk.com",database="c63255cf-c589-4f6b-99c7-2d2e437566b5";
const hex=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const deny=()=>new Response(null,{status:404,headers:{"cache-control":"private, no-store"}});
// Only the verified machine assertion AND exact run-scoped control secret may
// receive a fixed diagnosis. All unauthenticated responses remain unmarked.
const diagnosed=(status,code)=>new Response(null,{status,headers:{
 "cache-control":"private, no-store",[VOICE_CONTROL_RESULT_HEADER]:code}});
function same(a,b){if(!hex(a)||!hex(b))return false;let x=0;for(let i=0;i<64;i++)x|=a.charCodeAt(i)^b.charCodeAt(i);return x===0}
function scope(env,now){
 const id=/^(dock-fixture-[a-f0-9]{32})-tenant$/.exec(env?.DOCK_RESEARCH_FIXTURE_TENANT_ID??"");
 const vendor=env?.DOCK_VENDOR_REHEARSAL_ENABLED==="true"&&env.DOCK_VENDOR_WINDOW_NATIVE==="true"&&
    env.THEBE_LIVE_VOICE_ENABLED==="false"&&env.DOCK_VOICE_WINDOW_NATIVE!=="true";
 const voice=env?.THEBE_LIVE_VOICE_ENABLED==="true"&&env.DOCK_VOICE_WINDOW_NATIVE==="true"&&
    env.DOCK_VENDOR_REHEARSAL_ENABLED!=="true";
 const rawDeadline=vendor?env.DOCK_VENDOR_REHEARSAL_DEADLINE:env?.DOCK_STAGING_VOICE_WINDOW_DEADLINE;
 const deadline=Number(rawDeadline);
 const control=env?.DOCK_VOICE_WINDOW_CONTROL,hash=env?.DOCK_VOICE_WINDOW_SESSION_HASH,csrf=env?.DOCK_VOICE_WINDOW_CSRF;
 if(env?.APP_ENV!=="staging"||env.DOCK_STAGING_WORKSPACE_ORIGIN!==origin||
    env.DOCK_STAGING_ADMISSION_ENABLED!=="true"||!(voice||vendor)||!id||env.DOCK_RESEARCH_FIXTURE_USER_ID!==id[1]+"-user"||
    !/^\d{13}$/.test(rawDeadline??"")||!Number.isSafeInteger(deadline)||
    deadline-now>300000||now-deadline>900000||!hex(control)||!hex(hash)||!hex(csrf)||
    new Set([control,hash,csrf]).size!==3)return null;
 return {id:id[1],deadline,hash,csrf,control};
}
export async function mutateVoiceWindow(env,action,now=Date.now()){
 const s=scope(env,now);if(!s)throw Error("voice_window_scope");
 const fixture=createDockFixtureAdapter({db:env.DB,databaseId:database,qualifiedDatabaseId:database,
  fixtureId:s.id,tokenHash:s.hash,csrfToken:s.csrf,voiceDeadlineMs:s.deadline});
 if(action==="absent")await fixture.assertAbsent();
 else if(action==="create"){
  if(now>=s.deadline)throw Error("voice_window_expired");
  await fixture.assertAbsent();await fixture.create();
 }else if(action==="revoke")await fixture.revoke();
 else if(action==="cleanup"){
  if(now<s.deadline)throw Error("voice_window_not_expired");
  // Cleanup is allowed only after the human window is closed. Revoke/readback first.
  await fixture.revoke();await fixture.remove();await fixture.assertAbsent();
 }else throw Error("voice_window_action");
 return {ok:true};
}
async function empty(request){
 if(request.headers.has("content-length")&&request.headers.get("content-length")!=="0")return false;
 if(!request.body)return true;
 const reader=request.body.getReader();try{const {done,value}=await reader.read();return done&&!value?.byteLength}
 catch{return false}finally{void reader.cancel().catch(()=>{});reader.releaseLock()}
}
// Run-scoped, fixed diagnostic codes only; no token, header, identity or error text.
let diagnosticDeadline;
const reportedCodes=new Set();
function logAuthDiagnostic(code,deadline){
 if(diagnosticDeadline!==deadline){diagnosticDeadline=deadline;reportedCodes.clear()}
 if(reportedCodes.has(code))return;
 reportedCodes.add(code);
 console.warn("dock_native_voice_auth_diagnostic:"+code);
}
export async function handleVoiceWindowControl(request,env,{fetchImpl=fetch,reportDiagnostic=logAuthDiagnostic}={}){
 const action=request.headers.get("x-dock-rehearsal-action");
 if(env?.APP_ENV!=="staging"||request.url!==origin+VOICE_WINDOW_CONTROL_PATH||request.method!=="POST"||
   request.headers.get("origin")!==origin||!["absent","create","revoke","cleanup"].includes(action))return deny();
 // Only the active voice absence/create boundary emits fixed diagnostic checkpoints.
 // Vendor, production, recovery and expired paths stay silent.
 const now=Date.now(),active=(action==="absent"||action==="create")&&env.DOCK_VOICE_WINDOW_NATIVE==="true"&&
   env.THEBE_LIVE_VOICE_ENABLED==="true"&&scope(env,now);
 const report=code=>{
  if(!active||Date.now()>=active.deadline)return;
  try{reportDiagnostic(action==="create"?"create_"+code:code,active.deadline)}catch{}
 };
 if(!same(request.headers.get("x-dock-rehearsal-control"),env.DOCK_VOICE_WINDOW_CONTROL)){
  if(hex(request.headers.get("x-dock-rehearsal-control"))&&request.headers.has("cf-access-jwt-assertion"))
   report("control_secret_rejected");
  return deny();
 }
 if(action==="create")report("control_received");
 try{
  const gateway=createAccessProtectedGateway({workspaceOrigin:origin,teamOrigin:env.DOCK_STAGING_ACCESS_TEAM_ORIGIN,
   audience:env.DOCK_STAGING_ACCESS_AUD,fetchImpl,
   onDenied:code=>report(code==="identity_rejected"?"machine_identity_rejected":code),
   authorizeIdentity:claims=>typeof claims.common_name==="string"&&claims.common_name.length>0&&!claims.email,
   forward:async verified=>{
    if(action==="create")report("control_authenticated");
    if(!scope(env,Date.now()))return diagnosed(404,"scope_rejected");
    if(!await empty(verified))return diagnosed(404,"body_rejected");
    try{
     const result=await mutateVoiceWindow(env,action);
     if(action==="create")report("result_confirmed");
     return Response.json(result,{headers:{"cache-control":"private, no-store"}});
    }
    catch(error){
     const code=VOICE_CONTROL_MUTATION_CODES.includes(error?.message)?error.message:"mutation_unverified";
     return diagnosed(409,code);
    }
   }});
  return await gateway.fetch(request);
 }catch{report("gateway_configuration_rejected");return deny()}
}
