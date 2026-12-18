import {relayStagingDockResearch, stagingDockCapabilities} from "./general-ai-dock-staging-relay.js";
import {verifyDockResearchFixture} from "./general-ai-staging-entry.js";

// Compose into the authenticated staging workspace only.
export async function handleStagingDockResearch(request, env) {
  const capabilities=stagingDockCapabilities(env);
  if(!capabilities)return new Response(null,{status:404,headers:{"cache-control":"no-store"}});
  const incomingRay = request.headers.get("cf-ray") ?? "";
  const traceRay = env?.APP_ENV === "staging" && env.DOCK_STAGING_TRACE_ENABLED === "true" &&
    /^[0-9a-f]{16}(?:-[A-Z]{3})?$/.test(incomingRay) ? incomingRay : "";
  if (traceRay) console.info(JSON.stringify({event: "dock_workspace_received", ray: traceRay}));
  const response = await relayStagingDockResearch(request, {
    environment: env?.APP_ENV,
    enabled: env?.DOCK_STAGING_RESEARCH_ENABLED === "true",
    workspaceOrigin: env?.DOCK_STAGING_WORKSPACE_ORIGIN,
    pdfEnabled: capabilities.pdf,
    authorizeSyntheticSession: ({token, csrf}) => verifyDockResearchFixture(new Request(request.url, {
      headers: {cookie: "__Host-bw_session=" + token}
    }), env, csrf),
    traceRay,
    service: env?.STAGING_AI
  });
  if (response.status === 401 || response.status === 403) {
    response.headers.set("x-thebe-dock-staging-response", "workspace-relay");
  }
  if (traceRay) console.info(JSON.stringify({event: "dock_workspace_result", ray: traceRay, status: response.status}));
  return response;
}
