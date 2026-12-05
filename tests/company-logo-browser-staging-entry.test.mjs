import test from "node:test";
import assert from "node:assert/strict";
import entry from "../cloudflare/src/company-logo-browser-staging-entry.js";

const origin = "https://company-logo-staging.thebedesk-test.win";
const first = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
const csrf = "synthetic-csrf-token";

function setup(tenantId = first) {
  const calls = [];
  const env = {
    APP_ENV: "staging",
    THEBE_COMPANY_LOGO_ENABLED: "true",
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
