import { assessPrivateSession } from "./session-policy.mjs";

function reply(status, data) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

// Mount only in private staging. authenticate must verify the request's existing
// session and resolve its allowlist and synthetic tenant status server-side.
// leases must atomically reserve budget and serialize competing session operations
// across instances. Store only provider session IDs, never session tokens.
export function createNalediSessionHandler({
  origin, enabled = false, providerQualified = false, authenticate, leases, provider,
}) {
  return async function handleSession(request) {
    if (enabled !== true || new URL(request.url).origin !== origin) {
      return reply(404, { error: "not_found" });
    }
    if (request.headers.get("Origin") !== origin) {
      return reply(403, { error: "origin_denied" });
    }
    if (request.method !== "POST" && request.method !== "DELETE") {
      return reply(405, { error: "method_not_allowed" });
    }

    try {
      const identity = await authenticate(request);
      if (identity?.authenticated !== true || identity.allowed !== true ||
          identity.syntheticOnly !== true || typeof identity.tenantId !== "string" ||
          !identity.tenantId.trim() || typeof identity.userId !== "string" ||
          !identity.userId.trim()) {
        return reply(403, { error: "unauthorized" });
      }
      const owner = { tenantId: identity.tenantId, userId: identity.userId };

      if (request.method === "DELETE") {
        // Resolve the session by verified owner, never by a submitted provider ID.
        // The lease remains in place if teardown fails so the owner can retry.
        await leases.stopOwned(owner, sessionId => provider.stopSession(sessionId));
        return reply(200, { stopped: true });
      }

      const eligibility = {
        ...identity, enabled, providerQualified,
        microphoneConsent: identity.microphoneConsent === true,
      };
      const decision = assessPrivateSession({ ...eligibility, budgetReserved: true });
      if (!decision.ok) return reply(403, { error: decision.reason });

      const reservation = await leases.reserve(owner, { maxDurationSeconds: 60 });
      if (!reservation) return reply(409, { error: "session_or_budget_unavailable" });

      let grant;
      try {
        grant = await provider.createSession({ ...eligibility, budgetReserved: true });
        if (!grant.ok) {
          await reservation.release();
          return reply(403, { error: grant.reason });
        }
        await reservation.bind(grant.sessionId);
        return reply(201, grant);
      } catch (error) {
        // Keep the reservation if provider teardown cannot be confirmed.
        if (grant?.ok) await provider.stopSession(grant.sessionId);
        await reservation.release();
        throw error;
      }
    } catch {
      return reply(503, { error: "sandbox_session_unavailable" });
    }
  };
}
