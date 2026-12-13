import {relayStagingDockResearch} from "./general-ai-dock-staging-relay.js";
import {verifyDockResearchFixture} from "./general-ai-staging-entry.js";

// Compose into the authenticated staging workspace only.
export async function handleStagingDockResearch(request, env) {
  const response = await relayStagingDockResearch(request, {
    environment: env?.APP_ENV,
    enabled: env?.DOCK_STAGING_RESEARCH_ENABLED === "true",
    workspaceOrigin: env?.DOCK_STAGING_WORKSPACE_ORIGIN,
    authorizeSyntheticSession: ({token, csrf}) => verifyDockResearchFixture(new Request(request.url, {
      headers: {cookie: "__Host-bw_session=" + token}
    }), env, csrf),
    service: env?.STAGING_AI
  });
  if (response.status === 401 || response.status === 403) {
    response.headers.set("x-thebe-dock-staging-response", "workspace-relay");
  }
  return response;
}
