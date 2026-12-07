import worker from "./worker.js";

const allowedRequests = new Set([
  "GET /api/statutory-calendar",
  "POST /api/statutory-calendar/paye-confirmation",
  "POST /api/statutory-calendar/recalculate",
]);

// Invoked only through a private service binding. The application Worker still
// enforces the authenticated session, origin, CSRF and tenant permissions.
export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (
      env.APP_ENV !== "staging" ||
      env.PAYE_CONFIRMATION_STAGING_ENABLED !== "true" ||
      env.PAYE_SCHEDULER_STAGING_ENABLED !== "true" ||
      url.origin !== env.PUBLIC_ORIGIN ||
      !allowedRequests.has(request.method + " " + url.pathname)
    ) {
      return Response.json({error: "not_found"}, {
        status: 404,
        headers: {"cache-control": "no-store"},
      });
    }
    return worker.fetch(request, env, ctx);
  },
};
