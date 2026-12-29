import {isVendorDockPath, relayVendorDockRequest, vendorDockWindowOpen} from "./vendor-dock-staging-relay.js";
import {handleDockStagingAdmission} from "./general-ai-dock-staging-admission.js";
import {handleAgenticLiveVoiceRequest} from "./agentic-live-voice.js";
import workspace from "./release-governance-entry.js";
import {readDockResearchFixture} from "./general-ai-staging-entry.js";
import {handleStagingDockResearch} from "./general-ai-dock-staging-entry.js";
import {hostedDocumentWindowOpen, stagingDockCapabilities} from "./general-ai-dock-staging-relay.js";
import {handleDocumentWindowControl,DOCUMENT_WINDOW_CONTROL_PATH} from "./general-ai-dock-staging-document-window-control.js";
import {handleVoiceWindowControl, VOICE_WINDOW_CONTROL_PATH} from "./general-ai-dock-staging-voice-window-control.js";
import {handleNativeDockReuse, NATIVE_REUSE_PATH} from "./general-ai-dock-native-reuse.js";

// This entrypoint is for the protected staging workspace build only.
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (env?.APP_ENV !== "staging" || url.origin !== env.DOCK_STAGING_WORKSPACE_ORIGIN) {
      return new Response(null, {status: 404, headers: {"cache-control": "no-store"}});
    }
    // Native fixture cleanup is machine-only and bounded, including after human expiry.
    if (url.pathname === VOICE_WINDOW_CONTROL_PATH) return handleVoiceWindowControl(request, env);
    // An interrupted runner cannot leave this specific voice profile reachable.
    const vendorDeadline = env.DOCK_VENDOR_REHEARSAL_ENABLED === "true" ? env.DOCK_VENDOR_REHEARSAL_DEADLINE : undefined;
    if (env.DOCK_VENDOR_REHEARSAL_ENABLED === "true" &&
        (!/^[0-9]{13}$/.test(vendorDeadline ?? "") || Date.now() >= Number(vendorDeadline))) {
      return new Response(null, {status: 404, headers: {"cache-control": "no-store"}});
    }
    const voiceDeadline = env.DOCK_STAGING_VOICE_WINDOW_DEADLINE;
    if (voiceDeadline !== undefined &&
        (!/^[0-9]{13}$/.test(voiceDeadline) || Date.now() >= Number(voiceDeadline))) {
      return new Response(null, {status: 404, headers: {"cache-control": "no-store"}});
    }
    if (voiceDeadline !== undefined && (url.pathname === "/api/ai/general" || url.pathname === "/api/ai/exports/staging-pdf")) {
      return new Response(null, {status: 404, headers: {"cache-control": "no-store"}});
    }
    // Reserve the existing 60-second client duration plus the maximum 30-second
    // provider setup time. Do not start a new call near the window deadline.
    if (voiceDeadline !== undefined && url.pathname === "/api/agentic/live/session" &&
        Number(voiceDeadline) - Date.now() < 90_000) {
      return new Response(null, {status: 404, headers: {"cache-control": "no-store"}});
    }
    // A scoped machine cleanup control remains available for a bounded grace
    // period after all human/provider traffic is disabled.
    if (url.pathname === DOCUMENT_WINDOW_CONTROL_PATH) return handleDocumentWindowControl(request, env);
    if (env.DOCK_STAGING_PROVIDER === "openai-document" && !hostedDocumentWindowOpen(env)) {
      return new Response(null, {status: 404, headers: {"cache-control": "no-store"}});
    }
    if (url.pathname === NATIVE_REUSE_PATH) return handleNativeDockReuse(request, env);
    if (url.pathname === "/dock-staging/sign-in") return handleDockStagingAdmission(request, env);
    if (env.DOCK_STAGING_ADMISSION_ENABLED === "true") {
      const sessionCookies = (request.headers.get("cookie") ?? "").split(";")
        .map(cookie => cookie.trim())
        .filter(cookie => /^(?:__Host-bw_session|bw_session)\s*=/.test(cookie));
      if (sessionCookies.some(cookie => !/^(?:__Host-bw_session|bw_session)=[a-f0-9]{64}$/.test(cookie))) {
        return new Response(null, {status: 401, headers: {"cache-control": "no-store"}});
      }
    }
    if (isVendorDockPath(url.pathname)) return relayVendorDockRequest(request, env, readDockResearchFixture);
    if (url.pathname === "/api/ai/general" || url.pathname === "/api/ai/exports/staging-pdf") return handleStagingDockResearch(request, env);
    if (url.pathname.startsWith("/api/agentic/live/")) {
      const allowedRoute =
        (url.pathname === "/api/agentic/live/status" && request.method === "GET") ||
        (url.pathname === "/api/agentic/live/session" && request.method === "POST");
      if (!allowedRoute || env.THEBE_LIVE_VOICE_ENABLED !== "true") {
        return new Response(null, {status: 404, headers: {"cache-control": "no-store"}});
      }
      const fixture = await readDockResearchFixture(request, env).catch(() => null);
      if (!fixture) {
        return new Response(null, {status: 401, headers: {"cache-control": "no-store"}});
      }
      return handleAgenticLiveVoiceRequest({request, env, dockStagingOnly: true});
    }
    const response = await workspace.fetch(request, env, ctx);
    if (request.method !== "GET" || url.pathname !== "/app/" || !response.ok ||
        !response.headers.get("content-type")?.toLowerCase().startsWith("text/html") ||
        typeof env.STAGING_AI?.fetch !== "function") {
      return response;
    }

    const capabilities = env.DOCK_STAGING_RESEARCH_ENABLED === "true" ? stagingDockCapabilities(env) : null;
    const vendorWindow = url.origin === "https://dock-staging.thebedesk.com" &&
      env.DOCK_STAGING_ADMISSION_ENABLED === "true" && vendorDockWindowOpen(env);
    if (!capabilities && !vendorWindow) return response;
    const fixture = await readDockResearchFixture(request, env).catch(() => null);
    if (!fixture) return response;
    const vendor = vendorWindow && fixture.role === "owner" && vendorDockWindowOpen(env);
    if (!capabilities && !vendor) return response;

    const headers = new Headers(response.headers);
    headers.set("cache-control", "private, no-store");
    headers.delete("etag");
    headers.delete("content-length");
    const html = new Response(response.body, {status: response.status, headers});
    return new HTMLRewriter().on("head", {
      element(head) {
        const document=capabilities?.documents?'<meta name="thebe-general-ai-documents-enabled" content="true">':"";
        const research=capabilities?.research?'<meta name="thebe-general-ai-research-enabled" content="true">':"";
        const pdf=capabilities?.pdf?'<meta name="thebe-ai-staging-pdf-download-enabled" content="true">':"";
        if (capabilities) head.prepend('<meta name="thebe-general-ai-enabled" content="true">'+document+research+pdf,{html:true});
        if (vendor) head.append('<meta name="thebe-vendor-dock-rehearsal" content="true"><link rel="stylesheet" href="/assets/vendor-retail-panel.css"><script type="module" src="/js/vendor-retail-bootstrap.mjs"></script>', {html:true});
      }
    }).transform(html);
  }
};
