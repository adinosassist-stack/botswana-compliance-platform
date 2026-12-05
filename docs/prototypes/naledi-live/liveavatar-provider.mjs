import { assessPrivateSession } from "./session-policy.mjs";

const API = "https://api.liveavatar.com/v1/sessions";
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Server-only adapter. The caller must derive eligibility from trusted staging
// state and retain the session ID against the authenticated owner for teardown.
export function createSandboxProvider({ apiKey, avatarId, voiceId, contextId, fetchImpl = fetch }) {
  if (!apiKey?.trim() || ![avatarId, voiceId, contextId].every(id => UUID.test(id))) {
    throw new Error("LiveAvatar sandbox configuration is incomplete");
  }

  async function request(path, body) {
    let response;
    try {
      response = await fetchImpl(API + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          "X-API-KEY": apiKey,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        // workerd requires manual redirect handling. Non-2xx responses fail below.
        redirect: "manual",
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new Error("LiveAvatar sandbox request failed");
    }
    if (!response.ok) throw new Error(`LiveAvatar sandbox HTTP ${response.status}`);
    const payload = await response.json().catch(() => null);
    if (payload?.code !== 100) throw new Error("Invalid LiveAvatar sandbox response");
    return payload.data;
  }

  return {
    async createSession(eligibility) {
      const decision = assessPrivateSession(eligibility);
      if (!decision.ok) return decision;

      const maxDurationSeconds = Math.min(60, decision.maxDurationSeconds);
      const data = await request("/token", {
        mode: "FULL",
        avatar_id: avatarId,
        avatar_persona: { voice_id: voiceId, context_id: contextId },
        interactivity_type: "PUSH_TO_TALK",
        is_sandbox: true,
        max_session_duration: maxDurationSeconds,
      });
      if (!UUID.test(data?.session_id) || typeof data?.session_token !== "string" ||
          !data.session_token.trim()) {
        throw new Error("Invalid LiveAvatar sandbox session");
      }
      return { ...decision, maxDurationSeconds, sessionId: data.session_id, sessionToken: data.session_token };
    },

    async stopSession(sessionId) {
      if (!UUID.test(sessionId)) throw new Error("Invalid LiveAvatar session ID");
      await request("/stop", { session_id: sessionId });
    },

    async verifySandboxUsage(sessionId) {
      if (!UUID.test(sessionId)) throw new Error("Invalid LiveAvatar session ID");
      const data = await request("/" + sessionId);
      return data?.id === sessionId && data?.is_sandbox === true && data?.credits_consumed === 0;
    },
  };
}
