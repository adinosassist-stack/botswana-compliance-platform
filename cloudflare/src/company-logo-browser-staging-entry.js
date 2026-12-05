import { companyLogoRoute, handleCompanyLogoRoute } from "./company-logo-settings.js";
import { normalizedCompanyLogoRequest } from "./production-entry.js";

const database = "5373c42d-940f-4dcc-9f1e-32acebfd0f1b";
const bucket = "bw-company-logo-private-staging";
const stagingOrigin = "https://company-logo-staging.thebedesk.com";
const authPaths = new Set(["/api/auth/me", "/__thebe_api/auth/me"]);
const signInPage = "/app/settings/company-logo/sign-in";
const signInApi = "/api/auth/login";
const assetPaths = new Set([
  "/assets/company-logo-settings.css",
  "/js/api-client.js",
  "/js/company-logo-settings.mjs",
  "/js/quotation-logo-api-client.mjs",
  "/js/quotation-logo-editor.mjs",
  "/js/quotation-logo-layout.mjs",
]);

function deny(status = 404) {
  return new Response(null, { status, headers: { "cache-control": "no-store" } });
}

function activeTestWindow(env) {
  const expires = Date.parse(env.LOGO_BROWSER_STAGING_EXPIRES_AT ?? "");
  const remaining = expires - Date.now();
  return remaining > 0 && remaining <= 15 * 60 * 1000;
}

function authorizedTenants(env) {
  const ids = (env.LOGO_BROWSER_STAGING_TENANTS ?? "").split(",");
  return ids.length === 2 && new Set(ids).size === 2 &&
    ids.every(id => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) ? new Set(ids) : null;
}

async function verifiedSession(request, env, tenants) {
  const headers = new Headers();
  for (const key of ["cookie", "origin"]) {
    const value = request.headers.get(key);
    if (value !== null) headers.set(key, value);
  }
  try {
    // A private, separately qualified staging application verifies the cookie.
    // Only the fixed auth endpoint is reachable through this service binding.
    const response = await env.STAGING_AUTH.fetch(new Request(
      new URL("/__thebe_api/auth/me", stagingOrigin), { headers },
    ));
    if (!response.ok) return deny(401);
    const session = await response.json();
    const actor = session?.user;
    if (!tenants.has(actor?.tenantId) || !["owner", "manager"].includes(actor.role) ||
        !actor.id || session.landingPath || typeof session.csrfToken !== "string" ||
        session.csrfToken.length < 12) return deny(403);
    return Response.json({
      user: { id: actor.id, tenantId: actor.tenantId, role: actor.role },
      csrfToken: session.csrfToken,
    }, { headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
  } catch {
    return deny(401);
  }
}

function signInDocument() {
  return new Response(`<!doctype html>
<html lang="en-BW"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Company Logo staging sign-in</title><link rel="stylesheet" href="/assets/company-logo-settings.css"></head>
<body><main class="cls-shell"><h1>Company Logo staging sign-in</h1>
<form id="logo-staging-sign-in"><label>Email <input type="email" name="email" required></label>
<label>Password <input type="password" name="password" required></label>
<button type="submit">Sign in</button></form><p role="status" id="logo-staging-status"></p></main>
<script type="module" src="/js/company-logo-staging-sign-in.mjs"></script></body></html>`, { headers: {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex,nofollow",
  } });
}

async function signIn(request, env, tenants) {
  if (request.headers.get("origin") !== stagingOrigin ||
      request.headers.get("content-type")?.split(";")[0] !== "application/json") return deny(403);
  try {
    const reader = request.body?.getReader();
    if (!reader) return deny(400);
    const decoder = new TextDecoder();
    let serialized = "";
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) {
        await reader.cancel();
        return deny(413);
      }
      serialized += decoder.decode(value, { stream: true });
    }
    const { email, password } = JSON.parse(serialized + decoder.decode());
    if (typeof email !== "string" ||
        !/^company-logo-[a-f0-9-]{36}@example\.test$/.test(email) ||
        typeof password !== "string" || password.length < 12 || password.length > 128) return deny(401);
    const userId = email.slice("company-logo-".length, -"@example.test".length);
    const userIds = (env.LOGO_BROWSER_STAGING_USERS ?? "").split(",");
    if (userIds.length !== 2 || new Set(userIds).size !== 2 || !userIds.includes(userId)) return deny(401);
    const tenantId = [...tenants][userIds.indexOf(userId)];
    const response = await env.STAGING_AUTH.fetch(new Request(new URL("/__thebe_api/auth/login", stagingOrigin), {
      method: "POST",
      headers: { "content-type": "application/json", origin: stagingOrigin },
      body: JSON.stringify({ email, password }),
    }));
    if (!response.ok) return deny(response.status === 429 ? 429 : 401);
    const session = await response.json();
    const actor = session?.user;
    const cookie = response.headers.get("set-cookie");
    if (actor?.id !== userId || actor.tenantId !== tenantId || actor.role !== "owner" ||
        session.landingPath || !cookie?.startsWith("__Host-bw_session=")) return deny(403);
    return Response.json({ ok: true }, { headers: {
      "set-cookie": cookie, "cache-control": "no-store", "x-content-type-options": "nosniff",
    } });
  } catch {
    return deny(400);
  }
}

// Deliberately has no deploy config or ingress. An Access-protected hostname and
// an independently qualified synthetic session issuer are separate prerequisites.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const tenants = authorizedTenants(env);
    if (url.origin !== stagingOrigin || env.APP_ENV !== "staging" ||
        env.LOGO_STAGING_D1_ID !== database || env.LOGO_STAGING_BUCKET !== bucket ||
        env.THEBE_COMPANY_LOGO_ENABLED !== "true" || !activeTestWindow(env) || !tenants ||
        !env.STAGING_AUTH || !env.ASSETS || !env.DB || !env.COMPANY_LOGOS ||
        !env.PUBLIC_RATE_LIMITER) return deny();

    if (request.method === "GET" && url.pathname === signInPage) return signInDocument();
    if (request.method === "GET" && url.pathname === "/js/company-logo-staging-sign-in.mjs") {
      return env.ASSETS.fetch(request);
    }
    if (request.method === "POST" && url.pathname === signInApi) return signIn(request, env, tenants);

    const verified = await verifiedSession(request, env, tenants);
    if (!verified.ok) return verified;
    if (request.method === "GET" && authPaths.has(url.pathname)) return verified;
    if (request.method === "GET" && assetPaths.has(url.pathname)) return env.ASSETS.fetch(request);

    const logoRequest = normalizedCompanyLogoRequest(request);
    if (!companyLogoRoute(new URL(logoRequest.url).pathname)) return deny();
    return handleCompanyLogoRoute({ request: logoRequest, env, fetchSession: async () => verified });
  },
};
