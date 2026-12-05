import { createSandboxProvider } from "./liveavatar-provider.mjs";
import { createSandboxLeases } from "./liveavatar-sandbox-leases.mjs";
import { createNalediSessionHandler } from "./liveavatar-session-handler.mjs";

// The private staging host supplies authenticated identity lookup and the
// singleton Durable Object's storage. Nothing is registered in production.
export function createNalediStagingHandler({
  config, storage, authenticate, fetchImpl = fetch,
}) {
  if (config.enabled !== true) {
    return () => Promise.resolve(new Response(null, { status: 404 }));
  }

  const origin = new URL(config.origin);
  if (origin.protocol !== "https:" || origin.origin !== config.origin) {
    throw new Error("Naledi requires an HTTPS staging origin");
  }

  return createNalediSessionHandler({
    origin: origin.origin,
    enabled: true,
    providerQualified: config.providerQualified === true,
    authenticate,
    leases: createSandboxLeases(storage),
    provider: createSandboxProvider({
      apiKey: config.apiKey,
      avatarId: config.avatarId,
      voiceId: config.voiceId,
      contextId: config.contextId,
      fetchImpl,
    }),
  });
}
