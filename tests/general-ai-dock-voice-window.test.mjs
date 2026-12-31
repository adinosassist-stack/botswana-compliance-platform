import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runNativeDockVoiceWindow, verifyVoiceServiceAccess, runDockVoiceWindow, VOICE_WINDOW_MS} from '../scripts/run-dock-voice-window.mjs';

function setup({fail=[],delay=0,abortOnWait=false}={}) {
  const seen=[];
  const abort=new AbortController();
  let time=1_800_000_000_000;
  const deadline=time+VOICE_WINDOW_MS;
  const record=(phase,value)=>{seen.push(phase);if(fail.includes(phase))throw Error(phase);return value;};
  const options={
    fixture:{assertAbsent:()=>record(seen.length?'fixture-readback':'preflight'),
      create:()=>record('create'), revoke:()=>record('revoke'),remove:()=>record('remove')},
    activate:()=>{time+=delay;return record('activate',{workspace:'w',backend:'b'});},
    verifyActive:versions=>{assert.deepEqual(versions,{workspace:'w',backend:'b'});record('verify-active');},
    restore:()=>record('restore'),verifyRestored:()=>record('verify-restore'),
    deadline,now:()=>time,signal:abort.signal,
    wait:async(ms,_,{signal}={})=>{
      assert(ms>=0);
      if(signal && abortOnWait)abort.abort(Error('operator cancelled'));
      signal?.throwIfAborted();
      record(signal?'window':'drain');
      time+=ms;
    },
    report:log=>{assert.deepEqual(log,{phase:'dock_voice_window_open',expiresAt:new Date(deadline).toISOString()});record('report');},
  };
  return {seen,options};
}
const cleanup=['revoke','restore','drain','remove','fixture-readback','verify-restore'];
test('successful timed rehearsal revokes, restores and verifies clean before reporting success',async()=>{
  const {options,seen}=setup();
  const r=await runDockVoiceWindow(options);
  assert.deepEqual(seen,['preflight','create','activate','verify-active','report','window',...cleanup]);
  assert.equal(r.physicalAndroid,'operator_confirmation_required');
  assert.equal(r.rollbackVerified,true);
});
for (const phase of ['create','activate','verify-active','window']) {
  test(phase+' failure still runs full cleanup',async()=>{
    const {options,seen}=setup({fail:[phase]});
    await assert.rejects(runDockVoiceWindow(options),new RegExp(phase));
    assert.deepEqual(seen.slice(-6),cleanup);
  });
}
test('restore and fixture deletion are attempted even if revocation fails',async()=>{
  const {options,seen}=setup({fail:['revoke','restore','remove']});
  await assert.rejects(runDockVoiceWindow(options),/cleanup_unverified:session_revocation,worker_rollback,fixture_cleanup/);
  assert.deepEqual(seen.slice(-6),cleanup);
});
test('abort during the window cleans up and is not acceptance',async()=>{
  const {options,seen}=setup({abortOnWait:true});
  await assert.rejects(runDockVoiceWindow(options),/operator cancelled/);
  assert.deepEqual(seen.slice(-6),cleanup);
});
test('a slow deploy does not advertise an unusably short window',async()=>{
  const {options,seen}=setup({delay:VOICE_WINDOW_MS-2000});
  await assert.rejects(runDockVoiceWindow(options),/too_short/);
  assert(!seen.includes('report'));
  assert.deepEqual(seen.slice(-6),cleanup);
});
test('refuses unbounded deadlines and failed fixture preflight before mutations',async()=>{
  const {options,seen}=setup({fail:['preflight']});
  await assert.rejects(runDockVoiceWindow({...options,deadline:options.deadline+1}),/deadline_invalid/);
  assert.deepEqual(seen,[]);
  await assert.rejects(runDockVoiceWindow(options),/preflight/);
  assert.deepEqual(seen,['preflight']);
});

test('voice Access preflight uses only the pinned staging asset and service headers',async()=>{
  const serviceAuth={clientId:'test-id',clientSecret:'test-secret'};
  let request;
  await verifyVoiceServiceAccess({serviceAuth,fetchImpl:async(url,opts)=>{
    request={url,...opts};
    return new Response(null,{headers:{'content-type':'image/png'}});
  }});
  assert.equal(request.url,'https://dock-staging.thebedesk.com/assets/favicon-96.png');
  assert.equal(request.method,'HEAD');
  assert.equal(request.redirect,'manual');
  assert.deepEqual(request.headers,{'CF-Access-Client-Id':'test-id','CF-Access-Client-Secret':'test-secret'});
  assert.ok(request.signal instanceof AbortSignal);
});
test('voice preflight fails closed and keeps credentials and upstream messages out of errors',async()=>{
  const serviceAuth={clientId:'test-id',clientSecret:'test-secret'};
  for(const [status,reason] of [[401,'access_denied'],[403,'access_denied'],[302,'access_redirect'],
    [429,'rate_limited'],[503,'upstream_unavailable'],[200,'asset_unverified'],[0,'transport_unverified']]){
    await assert.rejects(verifyVoiceServiceAccess({serviceAuth,fetchImpl:async()=>{
      if(!status)throw Error('test-secret');
      return new Response('test-secret',{status,headers:{'content-type':'text/html'}});
    }}),{message:'voice_preflight_'+reason});
  }
  await assert.rejects(verifyVoiceServiceAccess({}),/voice_preflight_credentials/);
});
test('both private voice modes check service access before starting activation',()=>{
  const runner=readFileSync(new URL('../scripts/execute-dock-staging-research.mjs',import.meta.url),'utf8');
  const branch=runner.slice(runner.lastIndexOf('if (voiceDeployment) {'));
  const check=branch.indexOf('await verifyVoiceServiceAccess({serviceAuth});');
  assert.ok(check>0 && check<branch.indexOf('if (release735Voice)') && check<branch.indexOf('await runNativeDockVoiceWindow('));
});

function initialProbe(reason, failures, remaining=300000) {
  const calls=[];
  let now=0;
  const record=name=>async()=>{calls.push(name)};
  const options={
    now:()=>now,deadline:remaining,retryInitialVoiceProbe:true,
    activate:record('activate'),verifyActive:record('verify'),
    restore:record('restore'),verifyRestored:record('restored'),
    wait:async ms=>{now+=ms},
    control:async action=>{
      calls.push(action);
      if(action==='absent' && failures-->0)throw Error('voice_control_absent_unverified:'+reason);
    },
  };
  return {options,calls};
}
test('one transient unmarked voice 404 rechecks deployed versions before retrying only the initial read',async()=>{
  const {options,calls}=initialProbe('access_or_control_rejected',1);
  await runNativeDockVoiceWindow(options);
  assert.deepEqual(calls,['activate','verify','absent','verify','absent','create','revoke','cleanup','absent','restore','restored']);
});
test('persistent 404, explicit denials, short windows and default mode all roll back without creation',async()=>{
  for(const [reason,remaining,enabled,reads] of [
    ['access_or_control_rejected',300000,true,2],['access_or_control_rejected',135000,true,1],
    ['access_or_control_rejected',300000,false,1],['access_denied',300000,true,1],
    ['scope_rejected',300000,true,1],['body_rejected',300000,true,1],
  ]){
    const {options,calls}=initialProbe(reason,2,remaining);
    options.retryInitialVoiceProbe=enabled;
    await assert.rejects(runNativeDockVoiceWindow(options),{message:'voice_control_absent_unverified:'+reason});
    assert.equal(calls.filter(x=>x==='absent').length,reads);
    assert.ok(!calls.includes('create'));
    assert.deepEqual(calls.slice(-2),['restore','restored']);
  }
});


test('voice token metadata must bind exact service identity and survive the window plus recovery',async()=>{
  const {verifyVoiceServiceLifetime}=await import('../scripts/run-dock-voice-window.mjs');
  const now=1_800_000_000_000,deadline=now+300000,tokenId='12345678-1234-1234-1234-123456789abc';
  const serviceAuth={tokenId,clientId:'synthetic.access.example',clientSecret:'never-log-this'};
  const good={id:tokenId,client_id:serviceAuth.clientId,enabled:true,expires_at:new Date(deadline+960001).toISOString()};
  const check=(patch={})=>verifyVoiceServiceLifetime({serviceAuth,deadline,now:()=>now,api:async(method,path)=>{
    assert.equal(method,'GET');
    assert.equal(path,'/accounts/ddd23cab31928a4bb3d4998df9b26d1d/access/service_tokens/'+tokenId);
    return {success:true,result:{...good,...patch}};
  }});
  await check();
  for(const expires of [now-1,now+160000,deadline,deadline+45000,deadline+960000])
    await assert.rejects(check({expires_at:new Date(expires).toISOString()}),{message:'voice_preflight_service_lifetime_insufficient'});
  for(const patch of [{id:'wrong'},{client_id:'wrong'},{enabled:false},{enabled:undefined},{leak_reported_at:'2026-01-01T00:00:00Z'}])
    await assert.rejects(check(patch),{message:'voice_preflight_service_identity_unverified'});
  for(const expires_at of [undefined,'not-a-date','forever','2030-02-30T00:00:00Z'])
    await assert.rejects(check({expires_at}),{message:'voice_preflight_service_expiry_unverified'});
  for(const api of [async()=>{throw Error('never-log-this')},async()=>({success:false,result:good})])
    await assert.rejects(verifyVoiceServiceLifetime({serviceAuth,deadline,now:()=>now,api}),{message:'voice_preflight_service_metadata_unavailable'});
  await assert.rejects(verifyVoiceServiceLifetime({serviceAuth:{...serviceAuth,tokenId:'../other'},deadline,now:()=>now,api:async()=>{throw Error('must not read')}}),{message:'voice_preflight_service_identity_unverified'});
});
test('both voice modes check live expiry before activation and fixture creation',()=>{
  const runner=readFileSync(new URL('../scripts/execute-dock-staging-research.mjs',import.meta.url),'utf8');
  const branch=runner.slice(runner.lastIndexOf('if (voiceDeployment) {'));
  const check=branch.indexOf('await verifyVoiceServiceLifetime({api,serviceAuth,deadline});');
  assert.ok(check>branch.indexOf('const deadline=Date.now()+VOICE_WINDOW_MS;') && check<branch.indexOf('await runNativeDockVoiceWindow('));
});

test('Vendor checks machine access and recovery lifetime before staging mutations',()=>{
  const runner=readFileSync(new URL('../scripts/execute-dock-staging-research.mjs',import.meta.url),'utf8');
  const branch=runner.slice(runner.indexOf('if (vendor) {',runner.indexOf('if (deployOnly) {')),runner.lastIndexOf('if (voiceDeployment) {'));
  const access=branch.indexOf('await verifyVoiceServiceAccess({serviceAuth});');
  const lifetime=branch.indexOf('await verifyVoiceServiceLifetime({api,serviceAuth,deadline});');
  const mutation=branch.indexOf('await runNativeDockVoiceWindow(');
  assert.ok(access>=0 && lifetime>access && lifetime<mutation,
    'Expired or rejected machine credentials must stop before activating either Worker or creating fixtures');
});

test('automated private exercise runs after fixture creation and before verified cleanup',async()=>{
  let now=Date.now();const deadline=now+240000,calls=[];
  const result=await runNativeDockVoiceWindow({deadline,now:()=>now,wait:async ms=>{now+=ms},
    activate:async()=>{},verifyActive:async()=>{},
    control:async action=>calls.push(action),
    exercise:async()=>{calls.push('checkout')},
    restore:async()=>calls.push('restore'),verifyRestored:async()=>calls.push('restored')});
  assert.deepEqual(calls,['absent','create','checkout','revoke','cleanup','absent','restore','restored']);
  assert.equal(result.exercisePassed,true);
});

test('failed automated checkout still revokes, cleans and restores without retrying checkout',async()=>{
  let now=Date.now();const deadline=now+240000,calls=[];
  await assert.rejects(runNativeDockVoiceWindow({deadline,now:()=>now,wait:async ms=>{now+=ms},
    activate:async()=>{},verifyActive:async()=>{},control:async action=>calls.push(action),
    exercise:async()=>{calls.push('checkout');throw Error('synthetic_checkout_failed')},
    restore:async()=>calls.push('restore'),verifyRestored:async()=>calls.push('restored')}),/synthetic_checkout_failed/);
  assert.deepEqual(calls,['absent','create','checkout','revoke','cleanup','absent','restore','restored']);
});

