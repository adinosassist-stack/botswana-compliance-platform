import application from "./worker.js";

const origin = "https://company-logo-staging.thebedesk-test.win";
const database = "5373c42d-940f-4dcc-9f1e-32acebfd0f1b";
const allowed = new Set(["POST /__thebe_api/auth/login", "GET /__thebe_api/auth/me"]);

const deny = (status = 404) => new Response(null, { status, headers: { "cache-control": "no-store" } });

// Private service binding only. No public route or deployment configuration.
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.origin !== origin || !allowed.has(request.method + " " + url.pathname) ||
        env.APP_ENV !== "staging" || env.LOGO_STAGING_D1_ID !== database ||
        env.PUBLIC_ORIGIN !== origin || env.PUBLIC_APP_URL !== origin ||
        !env.DB || !env.SESSION_SECRET || !env.PUBLIC_RATE_LIMITER) return deny();
    try {
      const marker = await env.DB.prepare(
        "SELECT database_id FROM company_logo_browser_staging_identity WHERE database_id = ?",
      ).bind(database).first();
      if (marker?.database_id !== database) return deny();
      return await application.fetch(request, env, ctx);
    } catch {
      return deny(503);
    }
  },
};
