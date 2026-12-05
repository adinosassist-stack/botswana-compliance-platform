import assert from "node:assert/strict";
import { test } from "node:test";
import { createSandboxProvider } from "./liveavatar-provider.mjs";

const id = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
const config = { apiKey: "synthetic-key", avatarId: id, voiceId: id, contextId: id };
const eligible = {
  enabled: true, authenticated: true, tenantId: "synthetic-tenant", userId: "synthetic-user",
  allowed: true, syntheticOnly: true, microphoneConsent: true, providerQualified: true,
  budgetReserved: true,
};
const success = data => Response.json({ code: 100, data });

test("denied eligibility never contacts LiveAvatar", async () => {
  const provider = createSandboxProvider({ ...config, fetchImpl: () => assert.fail("provider called") });
  assert.deepEqual(await provider.createSession({ ...eligible, allowed: false }), {
    ok: false, reason: "unauthorized",
  });
});

test("mints a bounded sandbox token and projects only session data", async () => {
  const provider = createSandboxProvider({ ...config, fetchImpl: async (url, options) => {
    assert.equal(url, "https://api.liveavatar.com/v1/sessions/token");
    assert.equal(options.redirect, "manual");
    assert.equal(options.headers["X-API-KEY"], config.apiKey);
    assert.deepEqual(JSON.parse(options.body), {
      mode: "FULL", avatar_id: id, avatar_persona: { voice_id: id, context_id: id },
      interactivity_type: "PUSH_TO_TALK", is_sandbox: true, max_session_duration: 60,
    });
    return success({ session_id: id, session_token: "ephemeral", extra: "discarded" });
  } });
  assert.deepEqual(await provider.createSession(eligible), {
    ok: true, mode: "private_synthetic", recording: false, maxDurationSeconds: 60,
    sessionId: id, sessionToken: "ephemeral",
  });
});

test("provider errors omit response content", async () => {
  const provider = createSandboxProvider({
    ...config, fetchImpl: async () => new Response("private diagnostic", { status: 403 }),
  });
  await assert.rejects(provider.createSession(eligible), { message: "LiveAvatar sandbox HTTP 403" });
});

test("stop targets the given session and usage requires sandbox plus zero credits", async () => {
  let credits = 0;
  const provider = createSandboxProvider({ ...config, fetchImpl: async (url, options) => {
    if (options.method === "POST") {
      assert.equal(url, "https://api.liveavatar.com/v1/sessions/stop");
      assert.deepEqual(JSON.parse(options.body), { session_id: id });
      return success(null);
    }
    assert.equal(url, "https://api.liveavatar.com/v1/sessions/" + id);
    return success({ id, is_sandbox: true, credits_consumed: credits });
  } });
  await provider.stopSession(id);
  assert.equal(await provider.verifySandboxUsage(id), true);
  credits = 1;
  assert.equal(await provider.verifySandboxUsage(id), false);
});
