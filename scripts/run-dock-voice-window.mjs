import {setTimeout as sleep} from 'node:timers/promises';
import {voiceControlFailureKind} from '../server/dock-voice-control-results.mjs';

export const VOICE_WINDOW_MS = 300_000;
export const MIN_VOICE_WINDOW_REMAINING_MS = 120_000;

// All callbacks are restricted to the verified isolated staging target.
export async function runDockVoiceWindow({
  fixture, activate, verifyActive, restore, verifyRestored, deadline,
  now = Date.now, wait = sleep, signal, report = () => {},
}) {
  const remaining = () => deadline - now();
  if (!Number.isSafeInteger(deadline) || remaining() < MIN_VOICE_WINDOW_REMAINING_MS || remaining() > VOICE_WINDOW_MS) {
    throw Error('dock_voice_window_deadline_invalid');
  }
  await fixture.assertAbsent();
  signal?.throwIfAborted();
  let primary;
  const failures = [];
  const attempt = async (step, run) => {
    try { await run(); } catch { failures.push(step); }
  };
  try {
    // Creation may have succeeded despite an ambiguous transport error.
    await fixture.create();
    signal?.throwIfAborted();
    const versions = await activate();
    await verifyActive(versions);
    signal?.throwIfAborted();
    if (remaining() < MIN_VOICE_WINDOW_REMAINING_MS) throw Error('dock_voice_window_too_short');
    report({phase:'dock_voice_window_open', expiresAt:new Date(deadline).toISOString()});
    await wait(Math.max(0, remaining()), undefined, {signal});
  } catch (error) { primary = error; }
  // Revoke first. Stop new requests through rollback even if revocation fails.
  await attempt('session_revocation', () => fixture.revoke());
  await attempt('worker_rollback', restore);
  // Allow bounded staging route work already in flight to finish before deleting
  // its audit rows. This is not proof of provider-side WebRTC hangup.
  await attempt('inflight_drain', () => wait(45_000));
  await attempt('fixture_cleanup', () => fixture.remove());
  await attempt('fixture_readback', () => fixture.assertAbsent());
  await attempt('rollback_readback', verifyRestored);
  if (failures.length) throw Error('dock_voice_window_cleanup_unverified:' + failures.join(','));
  if (primary) throw primary;
  return {ok:true,rollbackVerified:true,syntheticCleanup:true,accessRevoked:true,
    physicalAndroid:'operator_confirmation_required'};
}

// Unlike the legacy API-write fixture, this fixed native control is reachable
// only while the independently approved staging workspace version is active.
export async function runNativeDockVoiceWindow({
  control, activate, verifyActive, restore, verifyRestored, deadline,
  now=Date.now,wait=sleep,signal,report=()=>{},retryInitialVoiceProbe=false,
  exercise,
}) {
  const remaining=()=>deadline-now();
  if(!Number.isSafeInteger(deadline)||remaining()<MIN_VOICE_WINDOW_REMAINING_MS||remaining()>VOICE_WINDOW_MS)
    throw Error("dock_voice_window_deadline_invalid");
  let touched=false,primary;const failures=[];
  const attempt=async(step,fn)=>{try{await fn();return true}catch{failures.push(step);return false}};
  try{
    signal?.throwIfAborted();
    const versions=await activate();await verifyActive(versions);
    try {
      await control("absent");
    } catch (error) {
      // A newly activated route may still serve the previous Worker. Retry
      // only the first read, reserving the full control request timeout.
      const delay=10_000, reserve=MIN_VOICE_WINDOW_REMAINING_MS+30_000;
      if (!retryInitialVoiceProbe || error?.message!=="voice_control_absent_unverified:access_or_control_rejected" ||
          remaining()<=reserve+delay) throw error;
      await wait(delay,undefined,{signal});
      signal?.throwIfAborted();
      await verifyActive(versions);
      signal?.throwIfAborted();
      if (remaining()<=reserve) throw error;
      await control("absent");
    }
    signal?.throwIfAborted();
    if(remaining()<MIN_VOICE_WINDOW_REMAINING_MS)throw Error("dock_voice_window_too_short");
    touched=true; // Ambiguous create still requires native cleanup.
    await control("create");
    if(remaining()<MIN_VOICE_WINDOW_REMAINING_MS)throw Error("dock_voice_window_too_short");
    report({phase:"dock_voice_window_open",expiresAt:new Date(deadline).toISOString()});
    if (exercise) {signal?.throwIfAborted();await exercise();}
    else await wait(Math.max(0,remaining()),undefined,{signal});
  }catch(error){primary=error}
  if(touched){
    await attempt("session_revocation",()=>control("revoke"));
    // Keep machine-only recovery available until all human access is
    // expired and the bounded in-flight drain has completed.
    const drained=await attempt("inflight_drain",()=>wait(Math.max(0,remaining())+45000));
    if(drained){
      await attempt("fixture_cleanup",()=>control("cleanup"));
      await attempt("fixture_readback",()=>control("absent"));
    }
  }
  await attempt("worker_rollback",restore);
  await attempt("rollback_readback",verifyRestored);
  if(failures.length)throw Error("dock_native_voice_cleanup_unverified:"+failures.join(","));
  if(primary)throw primary;
  return {ok:true,rollbackVerified:true,syntheticCleanup:true,accessRevoked:true,
    ...(exercise?{exercisePassed:true}:{}),physicalAndroid:"operator_confirmation_required"};
}
export function createNativeVoiceControlClient({serviceAuth,controlToken,fetchImpl=fetch}){
  if(!serviceAuth?.clientId||!serviceAuth.clientSecret||! /^[a-f0-9]{64}$/.test(controlToken??""))throw Error("voice_control_credentials");
  const origin="https://dock-staging.thebedesk.com";
  return async action=>{
    if(!["absent","create","revoke","cleanup"].includes(action))throw Error("voice_control_action");
    const rejected=kind=>Error("voice_control_"+action+"_unverified:"+kind);
    let result;
    try{
      result=await fetchImpl(origin+"/dock-staging/voice-window-control",{method:"POST",redirect:"manual",signal:AbortSignal.timeout(30000),headers:{
        origin,"CF-Access-Client-Id":serviceAuth.clientId,"CF-Access-Client-Secret":serviceAuth.clientSecret,
        "x-dock-rehearsal-control":controlToken,"x-dock-rehearsal-action":action}});
    }catch{throw rejected("transport_unverified")}
    if(result.status!==200)throw rejected(voiceControlFailureKind(result));
    try{if((await result.json()).ok!==true)throw Error()}
    catch{throw rejected("invalid_success_response")}
  };
}

/** Fail closed on unexpected uploaded resources before either private voice Worker is deployed. */
export function verifyNativeVoiceBindings(role, bindings) {
  if (!['workspace','backend'].includes(role) || !Array.isArray(bindings) ||
      bindings.some(binding => !binding || typeof binding.name !== 'string') ||
      new Set(bindings.map(binding=>binding.name)).size !== bindings.length)
    throw Error('dock_native_voice_binding_inventory_invalid');
  const databases=bindings.filter(binding=>binding.type==='d1');
  if (databases.length!==1 || databases[0].name!=='DB' ||
      databases[0].id!=='c63255cf-c589-4f6b-99c7-2d2e437566b5')
    throw Error('dock_native_voice_database_binding_mismatch');
  const services=bindings.filter(binding=>binding.type==='service');
  if (role==='workspace' ? services.length!==1 || services[0].name!=='STAGING_AI' ||
      services[0].service!=='bw-dock-private-ai-staging' : services.length!==0)
    throw Error('dock_native_voice_service_binding_mismatch');
}

// Exercise the protected origin before activation. This does not replace the
// signed control checks against the newly activated workspace.
export async function verifyVoiceServiceAccess({serviceAuth,fetchImpl=fetch}) {
  if (!serviceAuth?.clientId || !serviceAuth.clientSecret) throw Error('voice_preflight_credentials');
  let response;
  try {
    response=await fetchImpl('https://dock-staging.thebedesk.com/assets/favicon-96.png',{
      method:'HEAD',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10000),
      headers:{'CF-Access-Client-Id':serviceAuth.clientId,'CF-Access-Client-Secret':serviceAuth.clientSecret},
    });
  } catch { throw Error('voice_preflight_transport_unverified'); }
  if (response.status!==200) throw Error('voice_preflight_'+voiceControlFailureKind(response));
  if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='image/png')
    throw Error('voice_preflight_asset_unverified');
}

// The machine credential must survive the entire bounded recovery grace period
// (15 minutes past the human deadline), plus one minute of clock/transport slack.
// A successful asset probe alone cannot establish future credential validity.
export async function verifyVoiceServiceLifetime({api,serviceAuth,deadline,now=Date.now}) {
  if(typeof api!=='function'||! /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(serviceAuth?.tokenId??'')||
      typeof serviceAuth.clientId!=='string'||!serviceAuth.clientId)
    throw Error('voice_preflight_service_identity_unverified');
  const remaining=()=>deadline-now();
  if(!Number.isSafeInteger(deadline)||remaining()<MIN_VOICE_WINDOW_REMAINING_MS||remaining()>VOICE_WINDOW_MS)
    throw Error('dock_voice_window_deadline_invalid');
  let metadata;
  try {
    const response=await api('GET','/accounts/ddd23cab31928a4bb3d4998df9b26d1d/access/service_tokens/'+serviceAuth.tokenId);
    if(response?.success!==true||!response.result)throw Error();
    metadata=response.result;
  }catch{throw Error('voice_preflight_service_metadata_unavailable')}
  if(metadata.id!==serviceAuth.tokenId||metadata.client_id!==serviceAuth.clientId||
      metadata.enabled!==true||metadata.leak_reported_at)
    throw Error('voice_preflight_service_identity_unverified');
  const raw=metadata.expires_at;
  if(typeof raw!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(raw))
    throw Error('voice_preflight_service_expiry_unverified');
  const expiry=Date.parse(raw);
  const canonical=raw.includes('.')?raw.replace(/\.(\d{1,3})Z$/,(_,fraction)=>'.'+fraction.padEnd(3,'0')+'Z'):raw.replace(/Z$/,'.000Z');
  if(!Number.isFinite(expiry)||new Date(expiry).toISOString()!==canonical)
    throw Error('voice_preflight_service_expiry_unverified');
  if(expiry<=deadline+960_000)
    throw Error('voice_preflight_service_lifetime_insufficient');
  if(remaining()<MIN_VOICE_WINDOW_REMAINING_MS||remaining()>VOICE_WINDOW_MS)
    throw Error('dock_voice_window_deadline_invalid');
}
