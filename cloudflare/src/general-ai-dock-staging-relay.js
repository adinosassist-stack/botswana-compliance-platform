const path = "/api/ai/general";
const pdfPath = "/api/ai/exports/staging-pdf";
const backendOrigin = "https://ai-staging.thebedesk.com";
const maxRelayBodyBytes = 1024 * 1024;
const tokenPattern = /^[a-f0-9]{64}$/;
const deny = status => new Response(null, {status, headers: {"cache-control": "no-store"}});

// The deadline travels with the two private Worker versions. Even if the
// protected runner is interrupted, an expired hosted version cannot serve
// sign-in, application routes, or additional provider requests.
export function hostedDocumentWindowOpen(env, now=Date.now()) {
  const raw=env?.DOCK_DOCUMENT_WINDOW_DEADLINE;
  if(env?.APP_ENV!=="staging"||env?.DOCK_STAGING_PROVIDER!=="openai-document"||
     typeof raw!=="string"||!/^\d{13}$/.test(raw)||!Number.isSafeInteger(now))return false;
  const deadline=Number(raw);
  return deadline>now&&deadline-now<=10*60*1000;
}

// The new hosted document mode is fail-closed unless the complete staging
// invitation, persistence and PDF profile is present. Ordinary research and
// the separately reviewed Workers AI route keep their existing capabilities.
export function stagingDockCapabilities(env) {
  const mode=env?.DOCK_STAGING_PROVIDER;
  const documents=env?.THEBE_GENERAL_AI_DOCUMENTS_ENABLED==="true";
  const pdf=env?.THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED==="true";
  if(mode==="openai-document"){
    if(!hostedDocumentWindowOpen(env)||env.DOCK_STAGING_ADMISSION_ENABLED!=="true"||
       env.DOCK_STAGING_WORKSPACE_ORIGIN!=="https://dock-staging.thebedesk.com"||
       !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.DOCK_STAGING_ACCESS_TEAM_ORIGIN??"")||
       !/^[a-f0-9]{64}$/.test(env.DOCK_STAGING_ACCESS_AUD??"")||
       env.THEBE_GENERAL_AI_RESEARCH_ENABLED!=="false"||
       env.THEBE_LIVE_VOICE_ENABLED!=="false"||
       env.THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED!=="true"||!documents||!pdf)return null;
    return {documents:true,pdf:true,research:false};
  }
  const workers=mode==="workers-ai";
  return {documents:workers&&documents,pdf:workers&&documents&&pdf,research:!workers};
}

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
  environment, enabled, workspaceOrigin, authorizeSyntheticSession, service, traceRay, pdfEnabled=false
} = {}) {
  const url = new URL(request.url);
  const pdf=url.pathname===pdfPath;
  const target=pdf?pdfPath:path;
  if (environment !== "staging" || enabled !== true ||
      !/^https:\/\/[a-z0-9-]+\.thebedesk\.com$/.test(workspaceOrigin) ||
      workspaceOrigin === "https://www.thebedesk.com" ||
      url.origin !== workspaceOrigin || url.pathname !== target || (pdf && pdfEnabled!==true) || url.search) return deny(404);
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
    const upstreamRequest = new Request(backendOrigin + target, {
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
    if(pdf && upstream.ok){
      const disposition=upstream.headers.get("content-disposition")||"";
      if(upstream.headers.get("content-type")!=="application/pdf"||
         !/^attachment; filename="[A-Za-z0-9_-]{1,80}\.pdf"$/.test(disposition))return deny(502);
      if(await authorizeSyntheticSession({token,csrf})!==true)return deny(403);
      return new Response(upstream.body,{status:upstream.status,headers:{
        "content-type":"application/pdf","content-disposition":disposition,
        "cache-control":"private, no-store","x-content-type-options":"nosniff"
      }});
    }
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
