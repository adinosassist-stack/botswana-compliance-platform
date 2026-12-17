import { createAccessProtectedGateway } from "../../server/quotation-commercial-staging-gateway.mjs";

const browserOrigin = "https://employee-staging.thebedesk.com";
const internalOrigin = "https://employee-cash-staging.internal";
const assets = new Map([
  ["/js/owner-proactive-attention.mjs", "/js/owner-proactive-attention.mjs"],
  ["/assets/owner-command-centre.css", "/assets/owner-command-centre.css"],
  ["/", "/staging/employee-reporting.html"],
  ["/js/employee-browser-staging.mjs", "/js/employee-browser-staging.mjs"],
  ["/js/employee-daily-reporting.mjs", "/js/employee-daily-reporting.mjs"],
  ["/js/employee-daily-report-model.mjs", "/js/employee-daily-report-model.mjs"],
  ["/assets/employee-daily-reporting.css", "/assets/employee-daily-reporting.css"],
  ["/report/", "/report/index.html"],
  ["/js/api-client.js", "/js/api-client.js"],
  ["/js/employee-reporting-portal.js", "/js/employee-reporting-portal.js"],
  ["/assets/employee-reporting-portal.css", "/assets/employee-reporting-portal.css"],
  ["/assets/delivery-reminder-notifications.css", "/assets/delivery-reminder-notifications.css"],
  ["/assets/thebe-desk-logo-symbol.png", "/assets/thebe-desk-logo-symbol.png"],
  ["/assets/thebe-desk-favicon-512.png", "/assets/thebe-desk-favicon-512.png"],
]);
const denied = () => new Response("Not Found", { status: 404 });

export async function createEmployeeBrowserStaging(request, env, internal, allowOwnerDaily = () => false) {
  const url = new URL(request.url);
  const tester = env.STAFF_BROWSER_ACCESS_EMAIL_SHA256;
  if (env.APP_ENV !== "staging" || env.STAFF_BROWSER_QA_ENABLED !== "true" ||
      url.origin !== browserOrigin || !/^[a-f0-9]{64}$/.test(tester ?? "") || !env.ASSETS?.fetch ||
      !env.STAFF_BROWSER_ACCESS_TEAM_ORIGIN || !env.STAFF_BROWSER_ACCESS_AUD) return denied();
  try {
    const gateway = createAccessProtectedGateway({
    workspaceOrigin: browserOrigin,
    teamOrigin: env.STAFF_BROWSER_ACCESS_TEAM_ORIGIN,
    audience: env.STAFF_BROWSER_ACCESS_AUD,
    async authorizeIdentity(claims) {
      if (typeof claims.email !== "string" || claims.email.length > 254) return false;
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(claims.email.toLowerCase()));
      return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("") === tester;
    },
    async forward(verified) {
      if (verified.method === "GET" && assets.has(url.pathname)) {
        const asset = await env.ASSETS.fetch(new Request(browserOrigin + assets.get(url.pathname)));
        if (!asset.ok) return denied();
        const headers = new Headers(asset.headers);
        headers.set("cache-control", "private, no-store");
        headers.set("x-content-type-options", "nosniff");
        headers.set("referrer-policy", "no-referrer");
        headers.set("content-security-policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
        return new Response(asset.body, { status: asset.status, headers });
      }
      const isSession = /^(?:\/api\/auth|\/public\/employee)\/(?:login|logout)$/.test(url.pathname);
      const isReport = url.pathname === "/public/employee/cash/daily" ||
        /^\/api\/employee-self-service\/cash\/(?:daily(?:\/(?:export|[a-f0-9-]{36}(?:\/(?:review|reimbursements))?))?|advances)$/.test(url.pathname);
      const isAttention = url.pathname.startsWith("/api/ai/operator/attention") &&
        allowOwnerDaily(verified.method, url.pathname);
      const isLinkOperation = verified.method === "POST" && ["/public/daily-reporting/access", "/public/daily-reporting/submit"].includes(url.pathname) && allowOwnerDaily(verified.method, url.pathname);
      if ((!isSession && !isReport && !isAttention && !isLinkOperation) || !["GET", "POST"].includes(verified.method)) return denied();
      if (verified.method === "POST" && verified.headers.get("origin") !== browserOrigin) return denied();
      if (url.pathname.endsWith("/login")) {
        const data = await verified.clone().json();
        if (typeof data?.email !== "string" || !data.email.toLowerCase().endsWith("@example.test")) return denied();
      }
      const headers = new Headers();
      for (const name of ["accept", "content-type", "x-csrf-token", "x-staff-csrf"]) {
        const value = verified.headers.get(name);
        if (value) headers.set(name, value);
      }
      if (url.pathname === "/public/employee/cash/daily" && verified.headers.has("x-reporting-link")) {
        if (!allowOwnerDaily(verified.method, url.pathname)) return denied();
        const link = verified.headers.get("x-reporting-link");
        if (!/^[a-f0-9]{64}$/i.test(link ?? "")) return denied();
        headers.set("x-reporting-link", link);
      }
      const cookies = (verified.headers.get("cookie") ?? "").split(";").map(value => value.trim())
        .filter(value => /^(?:__Host-bw_session|__Host-thebe_staff_session)=/.test(value));
      if (cookies.length) headers.set("cookie", cookies.join("; "));
      headers.set("origin", internalOrigin);
      return internal(new Request(internalOrigin + url.pathname + url.search, {
        method: verified.method,
        headers,
        ...(verified.method === "POST" ? { body: verified.body, duplex: "half" } : {}),
      }));
    },
  });
    return await gateway.fetch(request);
  } catch {
    return denied();
  }
}
