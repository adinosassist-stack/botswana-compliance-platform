const path = "/api/ai/general";
const backendOrigin = "https://ai-staging.thebedesk.com";
const maxRelayBodyBytes = 1024 * 1024;
const tokenPattern = /^[a-f0-9]{64}$/;
const deny = status => new Response(null, {status, headers: {"cache-control": "no-store"}});

async function readRelayBody(body) {
  if (!body) return null;
  const reader = body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxRelayBodyBytes) {
        void reader.cancel().catch(() => {});
        return undefined;
      }
      chunks.push(value);
    }
    return new Blob(chunks);
  } finally {
    reader.releaseLock();
  }
}

export async function relayStagingDockResearch(request, {
  environment, enabled, workspaceOrigin, authorizeSyntheticSession, service, traceRay
} = {}) {
  const url = new URL(request.url);
  if (environment !== "staging" || enabled !== true ||
      !/^https:\/\/[a-z0-9-]+\.thebedesk\.com$/.test(workspaceOrigin) ||
      workspaceOrigin === "https://www.thebedesk.com" ||
      url.origin !== workspaceOrigin || url.pathname !== path || url.search) return deny(404);
  if (request.method !== "POST") return deny(405);
  if (request.headers.get("origin") !== workspaceOrigin) return deny(403);
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) return deny(415);

  const sessions = (request.headers.get("cookie") ?? "").split(";")
    .map(cookie => cookie.trim()).filter(cookie => cookie.startsWith("__Host-bw_session="));
  const token = sessions.length === 1 ? sessions[0].slice("__Host-bw_session=".length) : "";
  const csrf = request.headers.get("x-csrf-token") ?? "";
  if (!tokenPattern.test(token)) return deny(401);
  if (!tokenPattern.test(csrf)) return deny(403);
  const report = (outcome, status) => {
    if (traceRay) console.info(JSON.stringify({event: "dock_workspace_relay", ray: traceRay, outcome, status}));
  };
  if (typeof authorizeSyntheticSession !== "function" || typeof service?.fetch !== "function") {
    report("relay_dependency_missing", 503);
    return deny(503);
  }

  let stage = "session_check";
  try {
    if (await authorizeSyntheticSession({token, csrf}) !== true) {
      report("session_rejected", 403);
      return deny(403);
    }
    stage = "body_read";
    const body = await readRelayBody(request.body);
    if (body === undefined) return deny(413);

    stage = "request_construction";
    const upstreamRequest = new Request(backendOrigin + path, {
      method: "POST",
      headers: {
        origin: backendOrigin,
        "content-type": "application/json",
        cookie: "__Host-bw_session=" + token,
        "x-csrf-token": csrf,
        ...(traceRay ? {"x-thebe-dock-trace-ray": traceRay} : {})
      },
      body,
      redirect: "manual"
    });
    stage = "service_binding_fetch";
    report("service_binding_dispatch", null);
    const upstream = await service.fetch(upstreamRequest);
    if (!(upstream instanceof Response) || upstream.status >= 300 && upstream.status < 400) {
      report("upstream_response_rejected", 502);
      return deny(502);
    }
    stage = "response_construction";
    report("upstream_response", upstream.status);
    return new Response(upstream.body, {status: upstream.status, headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    }});
  } catch {
    report(stage + "_failed", 503);
    return deny(503);
  }
}
