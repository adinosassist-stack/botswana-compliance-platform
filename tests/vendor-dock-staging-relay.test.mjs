import {test} from "node:test";
import assert from "node:assert/strict";
import {handleVendorDockBackend, relayVendorDockRequest} from "../cloudflare/src/vendor-dock-staging-relay.js";

const fixture = {user_id: "actor", tenant_id: "tenant", role: "owner", csrf_token: "csrf"};
const readFixture = async () => fixture;
const workspace = "https://dock-staging.thebedesk.com";
const backend = "https://ai-staging.thebedesk.com";
function request(origin, path = "/api/vendor/locations", options = {}) {
  const headers = new Headers({
    cookie: "bw_session=" + "a".repeat(64),
    "x-vendor-actor": fixture.user_id,
    "x-vendor-tenant": fixture.tenant_id,
    ...options.headers
  });
  return new Request(origin + path, {...options, headers});
}

function profile() {
  return {
    APP_ENV: "staging",
    DOCK_STAGING_ADMISSION_ENABLED: "true",
    DOCK_VENDOR_REHEARSAL_ENABLED: "true",
    DOCK_VENDOR_REHEARSAL_DEADLINE: String(Date.now() + 60_000),
    VENDOR_POP_STAGING_DATABASE_ID: "812f9021-890b-41e6-8fa1-6001f90a9b53"
  };
}

test("the relay uses the isolated store and returns a private response", async () => {
  const env = profile();
  env.DB = {prepare() { assert.fail("auth database used for Vendor data"); }};
  env.VENDOR_DB = {prepare: () => ({bind(tenant) {
    assert.equal(tenant, fixture.tenant_id);
    return {all: async () => ({results: [{id: "shop", name: "Synthetic shop"}]})};
  }})};
  env.STAGING_AI = {fetch: request => handleVendorDockBackend(request, env, readFixture)};
  const response = await relayVendorDockRequest(request(workspace), env, readFixture);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), {items: [{id: "shop", name: "Synthetic shop"}]});
});

test("disabled, expired, wrong origin and shared bindings fail closed", async () => {
  const env = profile();
  env.STAGING_AI = {fetch() { assert.fail("unexpected backend call"); }};
  env.DB = env.VENDOR_DB = {prepare() { assert.fail("unexpected database call"); }};
  assert.equal((await handleVendorDockBackend(request(backend), env, readFixture)).status, 404);
  assert.equal((await relayVendorDockRequest(request(backend), env, readFixture)).status, 404);
  for (const overrides of [
    {APP_ENV: "production"},
    {DOCK_VENDOR_REHEARSAL_ENABLED: "false"},
    {DOCK_VENDOR_REHEARSAL_DEADLINE: String(Date.now() - 1)},
    {DOCK_VENDOR_REHEARSAL_DEADLINE: String(Date.now() + 900_000)}
  ]) {
    assert.equal((await relayVendorDockRequest(request(workspace), {...env, ...overrides}, readFixture)).status, 404);
  }
});

test("foreign scope, unexpected route, wrong method and missing CSRF cannot reach the backend", async () => {
  const env = profile();
  env.STAGING_AI = {fetch() { assert.fail("unexpected backend call"); }};
  const cases = [
    [request(workspace, undefined, {headers: {"x-vendor-tenant": "foreign"}}), 409],
    [request(workspace, "/api/vendor/unknown"), 404],
    [request(workspace, "/api/vendor/locations?tenant=foreign"), 404],
    [request(workspace, undefined, {method: "POST"}), 405],
    [request(workspace, "/api/vendor/locations/shop/events", {method: "POST", body: "{}"}), 403]
  ];
  for (const [input, status] of cases) {
    assert.equal((await relayVendorDockRequest(input, env, readFixture)).status, status);
  }
});

test("writes forward only canonical headers and reject upstream redirects", async () => {
  const env = profile();
  env.STAGING_AI = {async fetch(forwarded) {
    assert.equal(forwarded.redirect, "manual");
    assert.equal(forwarded.headers.get("origin"), backend);
    assert.equal(forwarded.headers.get("x-csrf-token"), "csrf");
    assert.equal(forwarded.headers.get("authorization"), null);
    assert.deepEqual(await forwarded.json(), {});
    return Response.redirect(backend + "/app/");
  }};
  const response = await relayVendorDockRequest(request(workspace, "/api/vendor/locations/shop/events", {
    method: "POST", body: "{}", headers: {origin: workspace, "x-csrf-token": "csrf", authorization: "ignored"}
  }), env, readFixture);
  assert.equal(response.status, 502);
  assert.equal(response.headers.get("location"), null);
});
