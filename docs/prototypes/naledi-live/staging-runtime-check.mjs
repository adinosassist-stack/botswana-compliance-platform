import assert from 'node:assert/strict';
import { generateKeyPairSync, createHmac, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Miniflare } from 'miniflare';

const origin = 'https://naledi-staging.thebedesk.com';
const issuer = 'https://naledi-test.cloudflareaccess.com';
const audience = 'naledi-qualification';
const tenant = '00000000-0000-4000-8000-000000000001';
const id = '00000000-0000-4000-8000-000000000002';
const secret = 'synthetic-secret-for-local-testing-only';
const csrf = 'synthetic-csrf-for-local-testing';
const cookie = 'synthetic-cookie-for-local-testing';
const providerId = '00000000-0000-4000-8000-000000000003';
const [workerPath, bundlePath] = process.argv.slice(2);
if (!workerPath || !bundlePath) throw new Error('Pass the Wrangler dry-run Worker and compiled browser bundle paths');
const bundle = await readFile(bundlePath);
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'local-key', alg: 'RS256' };
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const unsigned = encode({alg: 'RS256', kid: jwk.kid}) + '.' +
 encode({iss: issuer, aud: [audience], exp: Math.floor(Date.now() / 1000) + 300});
const jwt = unsigned + '.' + sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url');
const calls = [];

const mf = new Miniflare({
  modules: true,
  scriptPath: resolve(workerPath),
  modulesRoot: dirname(resolve(workerPath)),
  compatibilityDate: '2025-07-18',
  durableObjects: { NALEDI_SESSIONS: { className: 'NalediSandboxSession', useSQLite: true } },
  d1Databases: ['NALEDI_AUTH_DB'],
  bindings: {
    APP_ENV: 'naledi-private-staging', NALEDI_SANDBOX_ENABLED: 'true', NALEDI_PRIVATE_ORIGIN: origin,
    NALEDI_ACCESS_TEAM_ORIGIN: issuer, NALEDI_ACCESS_AUD: audience, NALEDI_SESSION_SECRET: secret,
    NALEDI_SYNTHETIC_TENANT_ID: tenant, NALEDI_SYNTHETIC_OWNER_ID: id,
    NALEDI_PROVIDER_QUALIFIED: 'true', LIVEAVATAR_API_KEY: 'synthetic-key',
    LIVEAVATAR_AVATAR_ID: id, LIVEAVATAR_VOICE_ID: id, LIVEAVATAR_CONTEXT_ID: id,
  },
  serviceBindings: {
    NALEDI_ASSETS: async () => new Response(bundle, { headers: { 'Content-Type': 'text/javascript' } }),
  },
  outboundService: async request => {
    const url = new URL(request.url);
    if (url.origin === issuer) return Response.json({ keys: [jwk] });
    assert.equal(url.origin, 'https://api.liveavatar.com');
    assert.equal(request.headers.get('X-API-KEY'), 'synthetic-key');
    calls.push(url.pathname);
    const input = await request.json();
    if (url.pathname.endsWith('/token')) {
      assert.equal(input.is_sandbox, true);
      assert.equal(input.max_session_duration, 60);
      return Response.json({ code: 100, data: { session_id: providerId, session_token: 'local-stream-token' } });
    }
    assert.equal(input.session_id, providerId);
    return Response.json({ code: 100 });
  },
});
try {
  const db = await mf.getD1Database('NALEDI_AUTH_DB');
  await db.batch([
    db.prepare('CREATE TABLE users(id TEXT, session_generation INTEGER)'),
    db.prepare('CREATE TABLE memberships(user_id TEXT, tenant_id TEXT, status TEXT, role TEXT)'),
    db.prepare('CREATE TABLE sessions(user_id TEXT, tenant_id TEXT, token_hash TEXT, session_generation INTEGER, csrf_token TEXT, expires_at TEXT)'),
    db.prepare('INSERT INTO users VALUES (?, 1)').bind(id),
    db.prepare("INSERT INTO memberships VALUES (?, ?, 'active', 'owner')").bind(id, tenant),
    db.prepare("INSERT INTO sessions VALUES (?, ?, ?, 1, ?, datetime('now','+10 minutes'))")
      .bind(id, tenant, createHmac('sha256', secret).update(cookie).digest('hex'), csrf),
  ]);
  const signed = { 'cf-access-jwt-assertion': jwt };
  const auth = { ...signed, Cookie: '__Host-bw_session=' + cookie };
  const mutate = { ...auth, Origin: origin, 'X-CSRF-Token': csrf, 'X-Naledi-Microphone-Consent': 'true' };
  const page = '/naledi/';
  const asset = '/naledi/assets/naledi-client.js';
  const session = '/api/naledi/session';
  const fetch = (route, headers, method = 'GET') => mf.dispatchFetch(origin + route, { headers, method });
  for (const path of [page, asset]) {
    assert.equal((await fetch(path, {})).status, 404);
    assert.equal((await fetch(path, signed)).status, 404);
  }
  assert.match(await (await fetch(page, auth)).text(), /Naledi AI/);
  assert.equal((await (await fetch(asset, auth)).arrayBuffer()).byteLength, bundle.byteLength);
  assert.equal((await fetch(session, { ...mutate, 'X-CSRF-Token': 'invalid' }, 'POST')).status, 403);
  assert.equal((await fetch(session, mutate, 'POST')).status, 201);
  assert.equal((await fetch(session, mutate, 'POST')).status, 409);
  assert.equal((await fetch(session, mutate, 'DELETE')).status, 200);
  assert.deepEqual(calls, ['/v1/sessions/token', '/v1/sessions/stop']);
  console.log('Worker runtime passed signed Access, synthetic D1, protected page/asset, CSRF, singleton reservation, and teardown checks.');
} finally {
  await mf.dispose();
}
