import { createEmployeeBrowserStaging } from "./employee-browser-staging.js";
import app, {
  authenticateWorkspaceSession,
  __v782179Test,
  __v782178Test,
  __v782195Test,
} from "./worker.js";
import {handleOwnerProactiveAttention} from "./owner-proactive-attention.js";
import { handleStaffManager, handleStaffPublic } from "./employee-self-service.js";

const { edgeScopedRateLimit } = __v782178Test;
const { readJson } = __v782179Test;
const { requestOriginAllowed } = __v782195Test;

const profile = "employee-cash-authenticated-staging";
const database = "adfa3871-5ecf-4672-8d2f-be9b142d5fc1";
const origin = "https://employee-cash-staging.internal";

const allowed = new Set([
  "POST /api/auth/login",
  "POST /api/auth/logout",
  "GET /api/auth/me",
  "POST /public/employee/accept",
  "POST /public/employee/login",
  "POST /public/employee/logout",
  "GET /public/employee/me",
  "GET /public/employee/cash",
  "GET /public/employee/reports",
  "POST /public/employee/reports",
  "POST /public/employee/cash/expenses",
  "POST /public/employee/cash/counts",
  "POST /api/employee-self-service/invitations",
  "GET /api/employee-self-service/cash",
  "POST /api/employee-self-service/cash/advances",
]);
const review = /^\/api\/employee-self-service\/cash\/(entries|counts)\/[a-f0-9-]{36}\/review$/i;

export function ownerDailyStagingRoute(method,path){
  if(path==="/public/employee/cash/daily")return ["GET","POST"].includes(method);
  if(method==="POST"&&["/public/daily-reporting/access","/public/daily-reporting/submit"].includes(path))return true;
  if(method==="GET"&&/^\/api\/employee-self-service\/cash\/daily(?:\/(?:export|[a-f0-9-]{36}))?$/.test(path))return true;
  if(method==="POST"&&/^\/api\/employee-self-service\/cash\/daily\/[a-f0-9-]{36}\/(?:review|reimbursements)$/.test(path))return true;
  return (method==="GET"&&path==="/api/ai/operator/attention")||(method==="POST"&&/^\/api\/ai\/operator\/attention\/(?:settings|refresh|[a-f0-9-]{36}\/(?:snooze|dismiss|resolve|approve-draft))$/.test(path));
}
const ownerDailyEnabled=env=>env.STAFF_STAGING_OWNER_DAILY_ENABLED==="true"&&env.THEBE_EMPLOYEE_DAILY_REPORTS_ENABLED==="true"&&env.THEBE_PROACTIVE_ALERTS_ENABLED==="true";

const error = (code, status) => Response.json({ error: code }, {
  status,
  headers: { "cache-control": "no-store" },
});

function csrfMatches(request, session) {
  const expected = session.csrf_token;
  const supplied = request.headers.get("x-csrf-token");
  if (!expected || !supplied || expected.length !== supplied.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ supplied.charCodeAt(index);
  }
  return difference === 0;
}

async function handleSyntheticWorkspace(request, url, env) {
  try {
    const auth = await authenticateWorkspaceSession(request, env);
    if (!auth) return error("unauthenticated", 401);
    if (auth.role !== (ownerDailyEnabled(env)?"owner":"manager") || !auth.email?.endsWith("@example.test")) {
      return error("forbidden", 403);
    }
    if (!requestOriginAllowed(request, env)) return error("origin_failed", 403);
    if (request.method !== "GET" && !csrfMatches(request, auth)) {
      return error("csrf_failed", 403);
    }
    if(url.pathname.startsWith("/api/ai/operator/attention"))return await handleOwnerProactiveAttention(request,{env,auth});
    return await handleStaffManager({
      request, url, env, auth, readJson,
      id: () => crypto.randomUUID(),
      json: (body, status = 200) => Response.json(body, {
        status, headers: { "cache-control": "no-store" },
      }),
    }) ?? error("not_found", 404);
  } catch {
    return error(ownerDailyEnabled(env)?"employee_owner_staging_unavailable":"employee_cash_staging_manager_unavailable", 503);
  }
}

async function handleSyntheticStaffAuth(request, url, env) {
  const json = (body, status = 200, headers = {}) => Response.json(body, {
    status, headers: { ...headers, "cache-control": "no-store" },
  });
  try {
    return await handleStaffPublic({
      request, url, env, json, readJson, requestOriginAllowed, edgeScopedRateLimit,
      rateLimitResponse: result => json({ error: "rate_limited" }, 429, {
        "retry-after": String(result.retryAfterSeconds || 60),
      }),
      id: () => crypto.randomUUID(),
    }) ?? error("not_found", 404);
  } catch {
    return error("employee_cash_staging_staff_auth_failed", 503);
  }
}

export function createEmployeeCashStagingEntry(application = app) {
  const internal = {
    async fetch(request, env, ctx) {
      const url = new URL(request.url);
      if (url.origin !== origin ||
          !(allowed.has(`${request.method} ${url.pathname}`) ||
            (request.method === "POST" && review.test(url.pathname)) ||
            (ownerDailyEnabled(env)&&ownerDailyStagingRoute(request.method,url.pathname)))) {
        return error("not_found", 404);
      }
      if (env.APP_ENV !== "staging" ||
          env.DEPLOYMENT_PROFILE !== profile ||
          env.STAFF_STAGING_D1_ID !== database ||
          !/^[a-f0-9]{40}$/.test(env.STAFF_STAGING_SOURCE_SHA ?? "") ||
          env.PUBLIC_ORIGIN !== origin || env.PUBLIC_APP_URL !== origin ||
          env.THEBE_STAFF_PORTAL_ENABLED !== "true" ||
          env.THEBE_EMPLOYEE_CASH_ENABLED !== "true" ||
          !env.DB || !env.SESSION_SECRET || !env.PUBLIC_RATE_LIMITER) {
        return error("employee_cash_staging_unqualified", 503);
      }

      try {
        const identity = await env.DB.prepare(
          "SELECT database_id, environment FROM employee_self_service_staging_identity WHERE id = 1",
        ).first();
        if (identity?.database_id !== database ||
            identity.environment !== "employee-self-service-isolated") {
          return error("employee_cash_staging_database_unqualified", 503);
        }
      } catch {
        return error("employee_cash_staging_database_unqualified", 503);
      }

      if (url.pathname === "/public/employee/reports" && env.STAFF_STAGING_REPORTS_ENABLED !== "true") {
        return error("not_found", 404);
      }
      if (url.pathname.startsWith("/api/employee-self-service/") || url.pathname.startsWith("/api/ai/operator/attention")) {
        return handleSyntheticWorkspace(request, url, env);
      }
      if (url.pathname === "/public/employee/accept" || url.pathname === "/public/employee/login") {
        return handleSyntheticStaffAuth(request, url, env);
      }
      return application.fetch(request, env, ctx);
    },
  };
  return {
    fetch(request, env, ctx) {
      if (new URL(request.url).origin === origin) return internal.fetch(request, env, ctx);
      return createEmployeeBrowserStaging(request, env, forwarded => internal.fetch(forwarded, env, ctx),
        (method, path) => ownerDailyEnabled(env) && ownerDailyStagingRoute(method, path));
    },
  };
}

export default createEmployeeCashStagingEntry();
