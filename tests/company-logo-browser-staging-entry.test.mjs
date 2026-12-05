import test from "node:test";
import assert from "node:assert/strict";
import entry from "../cloudflare/src/company-logo-browser-staging-entry.js";

import authEntry from "../cloudflare/src/company-logo-browser-staging-auth-entry.js";

const origin = "https://company-logo-staging.thebedesk.com";
const first = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
const csrf = "synthetic-csrf-token";

function setup(tenantId = first) {
  const calls = [];
  const env = {
    APP_ENV: "staging",
    THEBE_COMPANY_LOGO_ENABLED: "true",
    LOGO_BROWSER_STAGING_EXPIRES_AT: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    LOGO_STAGING_D1_ID: "5373c42d-940f-4dcc-9f1e-32acebfd0f1b",
    LOGO_STAGING_BUCKET: "bw-company-logo-private-staging",
    LOGO_BROWSER_STAGING_TENANTS: first + "," + second,
    STAGING_AUTH: { fetch: async request => {
      calls.push(request);
      if (!request.headers.has("cookie")) return new Response(null, { status: 401 });
      return Response.json({ user: { id: "synthetic-owner", tenantId, role: "owner" }, csrfToken: csrf });
    } },
    ASSETS: { fetch: async () => new Response("asset") },
    DB: { prepare: () => { throw Error("Unexpected database operation"); } },
    COMPANY_LOGOS: { get() {}, put() {}, delete() {} },
    PUBLIC_RATE_LIMITER: { limit: async () => ({ success: true }) },
  };
  return { env, calls };
}

function request(path, headers = {}) {
  return new Request(origin + path, { headers: { cookie: "session=synthetic", ...headers } });
}

test("rejects other origins and unqualified tenants before accessing bindings", async () => {
  const { env, calls } = setup();
  assert.equal((await entry.fetch(new Request("https://thebedesk.com/app/settings/company-logo"), env)).status, 404);
  assert.equal((await entry.fetch(request("/app/settings/company-logo"), {
    ...env, LOGO_BROWSER_STAGING_TENANTS: first,
  })).status, 404);
  assert.deepEqual(calls, []);
});

test("requires a verified session and rejects a tenant outside the fixture pair", async () => {
  const { env } = setup("33333333-3333-4333-8333-333333333333");
  assert.equal((await entry.fetch(request("/app/settings/company-logo"), env)).status, 403);
  assert.equal((await entry.fetch(new Request(origin + "/app/settings/company-logo"), env)).status, 401);
});

test("serves existing Company Settings and exposes only the fixed auth route and allowed assets", async () => {
  const { env, calls } = setup();
  const page = await entry.fetch(request("/app/settings/company-logo", { "x-tenant-id": second }), env);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Save company logo/);
  assert.equal(calls[0].url, origin + "/__thebe_api/auth/me");
  assert.equal(calls[0].headers.get("x-tenant-id"), null);
  assert.equal((await (await entry.fetch(request("/api/auth/me"), env)).json()).user.tenantId, first);
  assert.equal(await (await entry.fetch(request("/js/company-logo-settings.mjs"), env)).text(), "asset");
  assert.equal((await entry.fetch(request("/api/finance/transfer"), env)).status, 404);
});

test("preserves the existing origin and CSRF checks on upload", async () => {
  const { env } = setup();
  const response = await entry.fetch(new Request(origin + "/__thebe_api/quotation/logo/upload", {
    method: "POST", headers: { cookie: "session=synthetic", origin, "content-type": "image/png" },
    body: new Uint8Array([1]),
  }), env);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "company_logo_csrf_denied");
});

test("same-origin login uses the private verifier and only returns a cookie for the configured synthetic owner", async () => {
  const { env } = setup();
  const firstUser = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const secondUser = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  env.LOGO_BROWSER_STAGING_USERS = firstUser + "," + secondUser;
  const calls = [];
  env.STAGING_AUTH.fetch = async incoming => {
    calls.push({ url: incoming.url, body: await incoming.json(), givenTenant: incoming.headers.get("x-tenant-id") });
    return Response.json({ user: { id: firstUser, tenantId: first, role: "owner" } }, {
      headers: { "set-cookie": "__Host-bw_session=synthetic; Secure; HttpOnly; Path=/" },
    });
  };
  const login = (email, originHeader = origin) => new Request(origin + "/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", origin: originHeader, "x-tenant-id": second },
    body: JSON.stringify({ email, password: "synthetic-password" }),
  });
  const email = "company-logo-" + firstUser + "@example.test";
  assert.equal((await entry.fetch(login("real@example.test"), env)).status, 401);
  assert.equal((await entry.fetch(login(email, "https://example.test"), env)).status, 403);
  assert.deepEqual(calls, []);
  const reply = await entry.fetch(login(email), env);
  assert.equal(reply.status, 200);
  assert.match(reply.headers.get("set-cookie"), /^__Host-bw_session=/);
  assert.deepEqual(await reply.json(), { ok: true });
  assert.equal(calls[0].url, origin + "/__thebe_api/auth/login");
  assert.equal(calls[0].givenTenant, null);
  assert.equal(calls[0].body.email, email);
});

test("the private auth entry blocks unrelated paths and unqualified staging databases", async () => {
  let lookups = 0;
  const { env } = setup();
  Object.assign(env, {
    PUBLIC_APP_URL: origin, PUBLIC_ORIGIN: origin, SESSION_SECRET: "synthetic-secret",
    DB: { prepare: () => ({ bind: () => ({ first: async () => { lookups++; return null; } }) }) },
  });
  assert.equal((await authEntry.fetch(request("/api/finance/transfer"), env)).status, 404);
  assert.equal(lookups, 0);
  assert.equal((await authEntry.fetch(request("/__thebe_api/auth/me"), env)).status, 404);
  assert.equal(lookups, 1);
});

test("staging browser routes close before auth when the test window has expired", async () => {
  const { env, calls } = setup();
  for (const expires of ["", "invalid", new Date(Date.now() - 1000).toISOString(),
    new Date(Date.now() + 20 * 60 * 1000).toISOString()]) {
    assert.equal((await entry.fetch(request("/app/settings/company-logo"), {
      ...env, LOGO_BROWSER_STAGING_EXPIRES_AT: expires,
    })).status, 404);
  }
  assert.deepEqual(calls, []);
});
