import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/src/general-ai-dock-workspace-staging-worker.js';

const origin = 'https://dock-staging.thebedesk.com';
const env = {
  APP_ENV: 'staging',
  DOCK_STAGING_WORKSPACE_ORIGIN: origin,
  THEBE_LIVE_VOICE_ENABLED: 'true',
};

test('private Dock voice rejects requests outside the staging origin and fixture', async () => {
  const path = '/api/agentic/live/status';
  assert.equal((await worker.fetch(new Request('https://other.invalid' + path), env)).status, 404);
  assert.equal((await worker.fetch(new Request(origin + path), env)).status, 401);
  assert.equal((await worker.fetch(new Request(origin + path), {
    ...env,
    THEBE_LIVE_VOICE_ENABLED: 'false',
  })).status, 404);
});

test('private Dock voice does not expose marketing or delegation routes', async () => {
  const prefix = origin + '/api/agentic/live/';
  for (const path of ['marketing/status', 'marketing/session', 'delegation']) {
    const request = new Request(prefix + path, {
      method: path.endsWith('status') ? 'GET' : 'POST',
    });
    assert.equal((await worker.fetch(request, env)).status, 404);
  }
});

test('bounded voice profile denies all traffic after its deadline, including admission', async () => {
  for(const deadline of [String(Date.now()-60_000),'invalid','']){
    for(const path of ['/dock-staging/sign-in','/app/','/api/agentic/live/status']){
      const r=await worker.fetch(new Request(origin+path),{...env,DOCK_STAGING_VOICE_WINDOW_DEADLINE:deadline});
      assert.equal(r.status,404);
      assert.equal(r.headers.get('cache-control'),'no-store');
    }
  }
});
test('voice profile keeps the fixture gate and does not run research or PDF',async()=>{
  const bounded={...env,DOCK_STAGING_VOICE_WINDOW_DEADLINE:String(Date.now()+60_000)};
  assert.equal((await worker.fetch(new Request(origin+'/api/agentic/live/status'),bounded)).status,401);
  for(const path of ['/api/ai/general','/api/ai/exports/staging-pdf']){
    assert.equal((await worker.fetch(new Request(origin+path,{method:'POST'}),bounded)).status,404);
  }
});

test('voice window does not start a new live call in the final 90 seconds',async()=>{
  const r=await worker.fetch(new Request(origin+'/api/agentic/live/session',{method:'POST'}),
    {...env,DOCK_STAGING_VOICE_WINDOW_DEADLINE:String(Date.now()+89_000)});
  assert.equal(r.status,404);
});
