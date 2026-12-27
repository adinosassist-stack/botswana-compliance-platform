import {readGeneralAiJsonBody} from "./general-ai-request-body.js";
import {handleVendorRetailRequest} from "./vendor-retail-http.js";

const workspaceOrigin = "https://dock-staging.thebedesk.com";
const backendOrigin = "https://ai-staging.thebedesk.com";
const popDatabaseId = "812f9021-890b-41e6-8fa1-6001f90a9b53";
const root = "/api/vendor";
const maxBytes = 24 * 1024;
const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff"
};

export function isVendorDockPath(path) {
  return path === root || path.startsWith(root + "/");
}

function deny(status, error) {
  return new Response(JSON.stringify({error}), {status, headers: jsonHeaders});
}

export function vendorDockWindowOpen(env) {
  const deadline = env.DOCK_VENDOR_REHEARSAL_DEADLINE;
  if (env.APP_ENV !== "staging" || env.DOCK_VENDOR_REHEARSAL_ENABLED !== "true" ||
      !/^[0-9]{13}$/.test(deadline)) return false;
  const remaining = Number(deadline) - Date.now();
  return remaining > 0 && remaining <= 600_000;
}

async function authorize(request, env, readFixture, origin) {
  const url = new URL(request.url);
  if (!vendorDockWindowOpen(env) || url.origin !== origin || url.search || url.hash) {
    return {error: deny(404, "vendor_unavailable")};
  }
  const route = /^\/api\/vendor\/locations\/[A-Za-z0-9_-]{1,120}\/(day|events)$/.exec(url.pathname);
  const read = url.pathname === root + "/locations" || route?.[1] === "day";
  if (!read && route?.[1] !== "events") return {error: deny(404, "vendor_route_not_found")};
  if (request.method !== (read ? "GET" : "POST")) return {error: deny(405, "method_not_allowed")};

  const cookies = (request.headers.get("cookie") ?? "").split(";")
    .map(part => part.trim()).filter(part => /^(?:__Host-bw_session|bw_session)\s*=/.test(part));
  if (cookies.length !== 1 || !/^(?:__Host-bw_session|bw_session)=[a-f0-9]{64}$/.test(cookies[0])) {
    return {error: deny(401, "unauthenticated")};
  }
  let fixture;
  try {
    fixture = await readFixture(request, env);
  } catch {
    return {error: deny(503, "staging_auth_unavailable")};
  }
  if (!fixture) return {error: deny(401, "unauthenticated")};
  if (fixture.role !== "owner") return {error: deny(403, "vendor_forbidden")};
  if (request.headers.get("x-vendor-tenant") !== fixture.tenant_id ||
      request.headers.get("x-vendor-actor") !== fixture.user_id) {
    return {error: deny(409, "vendor_session_changed")};
  }
  const csrf = request.headers.get("x-csrf-token");
  if (!read && (request.headers.get("origin") !== origin || !csrf || fixture.csrf_token !== csrf)) {
    return {error: deny(403, "csrf_or_origin_failed")};
  }
  return {fixture, csrf, cookie: cookies[0], read, url};
}

export async function relayVendorDockRequest(request, env, readFixture) {
  if (env.DOCK_STAGING_ADMISSION_ENABLED !== "true" || typeof env.STAGING_AI?.fetch !== "function") {
    return deny(404, "vendor_unavailable");
  }
  const {error, fixture, csrf, cookie, read, url} = await authorize(request, env, readFixture, workspaceOrigin);
  if (error) return error;
  const headers = new Headers({
    "cookie": cookie,
    "x-vendor-tenant": fixture.tenant_id,
    "x-vendor-actor": fixture.user_id
  });
  let body;
  if (!read) {
    const parsed = await readGeneralAiJsonBody(request, maxBytes);
    if (!parsed.ok) return deny(parsed.status, parsed.error);
    body = JSON.stringify(parsed.value);
    headers.set("origin", backendOrigin);
    headers.set("x-csrf-token", csrf);
    headers.set("content-type", "application/json");
  }
  if (!vendorDockWindowOpen(env)) return deny(404, "vendor_unavailable");
  try {
    const upstream = await env.STAGING_AI.fetch(new Request(backendOrigin + url.pathname, {
      method: request.method, redirect: "manual", headers, body
    }));
    if (upstream.status >= 300 && upstream.status < 400 ||
        !upstream.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
      return deny(502, "vendor_backend_unavailable");
    }
    return new Response(upstream.body, {status: upstream.status, headers: jsonHeaders});
  } catch {
    return deny(502, "vendor_backend_unavailable");
  }
}

export async function handleVendorDockBackend(request, env, readFixture) {
  if (env.VENDOR_POP_STAGING_DATABASE_ID !== popDatabaseId || !env.VENDOR_DB?.prepare || env.VENDOR_DB === env.DB) {
    return deny(404, "vendor_unavailable");
  }
  const {error, fixture, url, read} = await authorize(request, env, readFixture, backendOrigin);
  if (error) return error;
  if (!vendorDockWindowOpen(env)) return deny(404, "vendor_unavailable");
  return handleVendorRetailRequest({
    request, url, env: {DB: env.VENDOR_DB, THEBE_VENDOR_MODE_ENABLED: "true"}, auth: fixture,
    mutationAllowed: () => !read && vendorDockWindowOpen(env),
    async readJson(input) {
      const parsed = await readGeneralAiJsonBody(input, maxBytes);
      if (!parsed.ok || !vendorDockWindowOpen(env)) throw new Error("invalid_request_body");
      return parsed.value;
    }
  });
}
