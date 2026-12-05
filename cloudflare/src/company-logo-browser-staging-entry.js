import { companyLogoRoute, handleCompanyLogoRoute } from "./company-logo-settings.js";
import { normalizedCompanyLogoRequest } from "./production-entry.js";

const database = "5373c42d-940f-4dcc-9f1e-32acebfd0f1b";
const bucket = "bw-company-logo-private-staging";
const stagingOrigin = "https://company-logo-staging.thebedesk-test.win";
const authPaths = new Set(["/api/auth/me", "/__thebe_api/auth/me"]);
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

// Deliberately has no deploy config or ingress. An Access-protected hostname and
// an independently qualified synthetic session issuer are separate prerequisites.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const tenants = authorizedTenants(env);
    if (url.origin !== stagingOrigin || env.APP_ENV !== "staging" ||
        env.LOGO_STAGING_D1_ID !== database || env.LOGO_STAGING_BUCKET !== bucket ||
        env.THEBE_COMPANY_LOGO_ENABLED !== "true" || !tenants ||
        !env.STAGING_AUTH || !env.ASSETS || !env.DB || !env.COMPANY_LOGOS ||
        !env.PUBLIC_RATE_LIMITER) return deny();

    const verified = await verifiedSession(request, env, tenants);
    if (!verified.ok) return verified;
    if (request.method === "GET" && authPaths.has(url.pathname)) return verified;
    if (request.method === "GET" && assetPaths.has(url.pathname)) return env.ASSETS.fetch(request);

    const logoRequest = normalizedCompanyLogoRequest(request);
    if (!companyLogoRoute(new URL(logoRequest.url).pathname)) return deny();
    return handleCompanyLogoRoute({ request: logoRequest, env, fetchSession: async () => verified });
  },
};
