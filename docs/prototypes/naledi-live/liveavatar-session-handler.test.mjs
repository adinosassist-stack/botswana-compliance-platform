import assert from "node:assert/strict";
import { test } from "node:test";
import { createNalediSessionHandler } from "./liveavatar-session-handler.mjs";

const origin = "https://naledi.example.test";
const identity = {
  authenticated: true, allowed: true, syntheticOnly: true,
  tenantId: "test-tenant", userId: "test-owner", microphoneConsent: true,
};
const grant = {
  ok: true, mode: "private_synthetic", sessionId: "provider-session",
  sessionToken: "short-lived-token", maxDurationSeconds: 60,
};
const req = (method = "POST", source = origin, body) =>
  new Request(origin + "/api/naledi/session", { method, headers: { Origin: source }, body });

function setup(overrides = {}) {
  const calls = [];
  const reservation = {
    bind: async id => calls.push(["bind", id]),
    release: async () => calls.push(["release"]),
  };
  const leases = {
    reserve: async (owner, options) => {
      calls.push(["reserve", owner, options]);
      return reservation;
    },
    stopOwned: async (owner, stop) => {
      calls.push(["stopOwned", owner]);
      await stop("owned-session");
    },
  };
  const provider = {
    createSession: async eligibility => {
      assert.equal(eligibility.budgetReserved, true);
      calls.push(["mint"]);
      return grant;
    },
    stopSession: async id => calls.push(["providerStop", id]),
  };
  const handle = createNalediSessionHandler({
    origin, enabled: true, providerQualified: true, authenticate: async () => identity,
    leases, provider, ...overrides,
  });
  return { handle, calls, reservation, leases };
}

test("trusted identity and reservation precede token issuance", async () => {
  const { handle, calls } = setup();
  const response = await handle(req());
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), grant);
  assert.deepEqual(calls, [
    ["reserve", { tenantId: "test-tenant", userId: "test-owner" }, { maxDurationSeconds: 60 }],
    ["mint"], ["bind", "provider-session"],
  ]);
});

test("cross-origin requests and non-synthetic identities cannot mint tokens", async () => {
  const { handle, calls } = setup({ authenticate: async () => ({ ...identity, syntheticOnly: false }) });
  assert.equal((await handle(req("POST", "https://outside.example.test"))).status, 403);
  assert.equal((await handle(req())).status, 403);
  assert.deepEqual(calls, []);
});

test("disabling staging or withholding qualification prevents token issuance", async () => {
  const disabled = setup({ enabled: false });
  const unqualified = setup({ providerQualified: false });
  assert.equal((await disabled.handle(req())).status, 404);
  assert.equal((await unqualified.handle(req())).status, 403);
  assert.deepEqual(disabled.calls, []);
  assert.deepEqual(unqualified.calls, []);
});

test("teardown resolves the session by owner even when a different ID appears in the body", async () => {
  const { handle, calls } = setup();
  assert.equal((await handle(req("DELETE", origin, '{"sessionId":"other-session"}'))).status, 200);
  assert.deepEqual(calls, [
    ["stopOwned", { tenantId: "test-tenant", userId: "test-owner" }],
    ["providerStop", "owned-session"],
  ]);
});

test("bind failure revokes the provider grant before releasing the lease", async () => {
  const { handle, calls, reservation } = setup();
  reservation.bind = async () => { throw new Error("private diagnostic"); };
  const response = await handle(req());
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "sandbox_session_unavailable" });
  assert.deepEqual(calls.slice(-2), [["providerStop", "provider-session"], ["release"]]);
});
