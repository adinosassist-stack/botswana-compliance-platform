import {createAccessProtectedGateway} from "../../server/quotation-commercial-staging-gateway.mjs";

import {hostedDocumentWindowOpen, stagingDockCapabilities} from "./general-ai-dock-staging-relay.js";

const hostedMode = env => env?.DOCK_STAGING_PROVIDER === 'openai-document';
// JWT signature, issuer, audience and expiry are checked by the Access gateway.
// Only the exact independently configured human tester can redeem the window.
export function authorizeHostedDocumentTester(env, claims) {
  const email=env?.DOCK_DOCUMENT_WINDOW_TESTER_EMAIL;
  return hostedDocumentWindowOpen(env) &&
    typeof email==='string' && email.length<=254 &&
    /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(email) &&
    typeof claims?.email==='string' && claims.email.toLowerCase()===email.toLowerCase() &&
    typeof claims.sub==='string' && claims.sub.length>0 &&
    !claims.common_name && !claims.service_token_id;
}

const rekey = `UPDATE sessions SET token_hash=?
  WHERE token_hash=? AND user_id=? AND tenant_id=? AND role='owner'
    AND expires_at>CURRENT_TIMESTAMP AND expires_at<=datetime('now','+15 minutes')
    AND EXISTS (
      SELECT 1 FROM users u JOIN memberships m ON m.user_id=u.id
      WHERE u.id=sessions.user_id AND m.tenant_id=sessions.tenant_id
        AND m.status='active' AND m.role='owner'
        AND u.email LIKE '%@%.invalid'
        AND u.session_generation=sessions.session_generation
    )
  RETURNING expires_at`;

function hex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

// The caller must verify Cloudflare Access and same-origin admission before exchange.
export async function exchangeDockStagingInvitation(env, ticket) {
  const {DB, SESSION_SECRET, DOCK_RESEARCH_FIXTURE_USER_ID: user,
    DOCK_RESEARCH_FIXTURE_TENANT_ID: tenant} = env ?? {};
  if (env?.APP_ENV !== 'staging' || env?.DOCK_STAGING_ADMISSION_ENABLED !== 'true' ||
      !/^dock-test-[a-f0-9]{64}$/.test(ticket ?? '') ||
      !/^dock-fixture-[a-f0-9]{32}-user$/.test(user ?? '') ||
      tenant !== user.replace(/-user$/, '-tenant') ||
      typeof SESSION_SECRET !== 'string' || SESSION_SECRET.length < 32 || !DB) return null;

  const hosted=hostedMode(env);
  if(hosted && (!stagingDockCapabilities(env) || ticket!==env.DOCK_DOCUMENT_WINDOW_INVITATION)) return null;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(SESSION_SECRET),
    {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const hash = async value => hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value))));
  const cookie = hex(crypto.getRandomValues(new Uint8Array(32)));
  // Hosted windows never extend a synthetic session beyond their deadline.
  const sql=hosted?rekey.replace("AND EXISTS (","AND expires_at<=datetime(?/1000,'unixepoch') AND EXISTS ("):rekey;
  const args=[await hash(cookie), await hash(ticket), user, tenant];
  if(hosted){
    if(!hostedDocumentWindowOpen(env)) return null;
    args.push(Number(env.DOCK_DOCUMENT_WINDOW_DEADLINE));
  }
  const row = await DB.prepare(sql).bind(...args).first();
  const expiresAt = Date.parse(String(row?.expires_at).replace(' ', 'T') + 'Z');
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now() ||
      (hosted&&!hostedDocumentWindowOpen(env))) return null;
  return {cookie, expiresAt};
}

function respond(body, status, extra = {}) {
  return new Response(body, {status, headers: {
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
    ...extra,
  }});
}

export async function handleDockStagingAdmission(request, env, {fetchImpl=fetch}={}) {
  const origin = env.DOCK_STAGING_WORKSPACE_ORIGIN;
  if (env.APP_ENV !== 'staging' || env.DOCK_STAGING_ADMISSION_ENABLED !== 'true' ||
      origin !== 'https://dock-staging.thebedesk.com') return respond(null, 404);

  const hosted=hostedMode(env);
  if(hosted && (!stagingDockCapabilities(env) ||
      !/^dock-test-[a-f0-9]{64}$/.test(env.DOCK_DOCUMENT_WINDOW_INVITATION??''))) return respond(null,404);

  try {
    const gateway = createAccessProtectedGateway({
      workspaceOrigin: origin,
      teamOrigin: env.DOCK_STAGING_ACCESS_TEAM_ORIGIN,
      audience: env.DOCK_STAGING_ACCESS_AUD,
      fetchImpl,
      authorizeIdentity: claims => !hosted || authorizeHostedDocumentTester(env,claims),
      forward: async verified => {
        if(hosted&&!hostedDocumentWindowOpen(env))return respond(null,404);
        if (verified.method === 'GET') {
          const form=hosted
            ?'<form method="post"><button name="admit" value="1">Sign in to synthetic test account</button></form>'
            :'<form method="post"><label>Invitation <input type="password" name="ticket" required maxlength="74"></label><button>Sign in</button></form>';
          return respond('<!doctype html><title>Dock staging sign-in</title><h1>Dock staging sign-in</h1>'+form, 200, {
            'content-type': 'text/html; charset=utf-8',
            'content-security-policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
            'referrer-policy': 'same-origin',
          });
        }
        if (verified.method !== 'POST' || verified.headers.get('origin') !== origin ||
            verified.headers.get('sec-fetch-site') !== 'same-origin' ||
            verified.headers.get('content-type') !== 'application/x-www-form-urlencoded') return respond(null, 403);
        const reader = verified.body?.getReader();
        if (!reader) return respond(null, 400);
        const decoder = new TextDecoder();
        let size = 0;
        let form = '';
        try {
          while (true) {
            const {done, value} = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > 512) return respond(null, 413);
            form += decoder.decode(value, {stream: true});
          }
          form += decoder.decode();
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        const params=new URLSearchParams(form);
        const tickets=params.getAll('ticket');
        const ticket=hosted
          ?(params.size===1&&params.get('admit')==='1'?env.DOCK_DOCUMENT_WINDOW_INVITATION:null)
          :(tickets.length===1?tickets[0]:null);
        const session=ticket?await exchangeDockStagingInvitation(env,ticket):null;
        if (!session) return respond('Invitation invalid or expired.', 401);
        return respond(null, 303, {
          location: '/app/',
          'set-cookie': '__Host-bw_session=' + session.cookie + '; Path=/; Secure; HttpOnly; SameSite=Strict; Expires=' +
            new Date(session.expiresAt).toUTCString(),
        });
      },
    });
    return await gateway.fetch(request);
  } catch {
    return respond(null, 404);
  }
}
