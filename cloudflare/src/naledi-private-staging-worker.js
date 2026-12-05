import { createAccessProtectedGateway } from "../../server/quotation-commercial-staging-gateway.mjs";
import { createQuotationPrivateD1SessionVerifier } from "../../server/quotation-private-d1-session-verifier.mjs";
import { createNalediStagingHandler } from "../../docs/prototypes/naledi-live/liveavatar-staging.mjs";

import { renderNalediStagingPage } from "../../docs/prototypes/naledi-live/liveavatar-page.mjs";

const origin = "https://naledi-staging.thebedesk.com";
const path = "/api/naledi/session";
const pagePath = "/naledi/";
const assetPath = "/naledi/assets/naledi-client.js";
const denied = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

function isEnabled(env) {
  return env.APP_ENV === "naledi-private-staging" && env.NALEDI_SANDBOX_ENABLED === "true" &&
    env.NALEDI_PRIVATE_ORIGIN === origin;
}

function isSessionRoute(request) {
  const url = new URL(request.url);
  if (url.origin !== origin || url.search) return false;
  if (request.method === "GET") return [pagePath, assetPath].includes(url.pathname);
  return url.pathname === path && (request.method === "POST" || request.method === "DELETE");
}

// Standalone staging entry point. Only the Access-verified gateway forwards to
// the singleton Durable Object. Bind a dedicated synthetic authentication DB.
export default {
  async fetch(request, env) {
    if (!isEnabled(env) || !isSessionRoute(request)) return denied();
    try {
      const gateway = createAccessProtectedGateway({
        workspaceOrigin: origin,
        teamOrigin: env.NALEDI_ACCESS_TEAM_ORIGIN,
        audience: env.NALEDI_ACCESS_AUD,
        forward: verified => env.NALEDI_SESSIONS
          .get(env.NALEDI_SESSIONS.idFromName("sandbox")).fetch(verified),
      });
      return await gateway.fetch(request);
    } catch {
      return denied();
    }
  },
};

export class NalediSandboxSession {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    const env = this.env;
    if (!isEnabled(env) || !isSessionRoute(request)) return denied();
    try {
      // Reuse the existing short-lived HMAC session and CSRF verification
      // protocol. Its environment tag is internal to that verifier.
      const verifier = createQuotationPrivateD1SessionVerifier({
        enabled: true,
        environment: "quotation-private-staging",
        authDb: env.NALEDI_AUTH_DB,
        sessionSecret: env.NALEDI_SESSION_SECRET,
        expectedTenantId: env.NALEDI_SYNTHETIC_TENANT_ID,
      });
      const actor = await verifier.readVerifiedBrowserSession({ request });
      if (!actor || actor.role !== "owner" || actor.userId !== env.NALEDI_SYNTHETIC_OWNER_ID) return denied();

      if (request.method === "GET") {
        if (new URL(request.url).pathname === pagePath) return renderNalediStagingPage(actor.csrfToken);
        const asset = await env.NALEDI_ASSETS.fetch(new Request(origin + assetPath));
        if (!asset.ok || !/^(text|application)\/javascript\b/i.test(asset.headers.get("Content-Type") || "")) {
          return denied();
        }
        return new Response(asset.body, {
          headers: { "Content-Type": "text/javascript; charset=utf-8",
            "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
        });
      }

      const handler = createNalediStagingHandler({
        config: {
          enabled: true,
          origin,
          providerQualified: env.NALEDI_PROVIDER_QUALIFIED === "true",
          apiKey: env.LIVEAVATAR_API_KEY,
          avatarId: env.LIVEAVATAR_AVATAR_ID,
          voiceId: env.LIVEAVATAR_VOICE_ID,
          contextId: env.LIVEAVATAR_CONTEXT_ID,
        },
        storage: this.state.storage,
        authenticate: async incoming => {
          if (!await verifier.verifyMutation({ request: incoming, actor, companyId: actor.tenantId })) {
            return null;
          }
          return {
            authenticated: true,
            allowed: true,
            syntheticOnly: true,
            tenantId: actor.tenantId,
            userId: actor.userId,
            microphoneConsent: incoming.headers.get("x-naledi-microphone-consent") === "true",
          };
        },
      });
      return await handler(request);
    } catch {
      return denied();
    }
  }
}
