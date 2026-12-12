import { mountEmployeeDailyReporting } from "./employee-daily-reporting.mjs";

import { mountOwnerProactiveAttention } from "./owner-proactive-attention.mjs";

const form = document.querySelector("#sign-in");
const signOut = document.querySelector("#sign-out");
const status = document.querySelector("#status");
let session;

async function api(path, { method = "GET", body } = {}) {
  const headers = new Headers({ accept: "application/json" });
  if (body !== undefined) headers.set("content-type", "application/json");
  if (session && method !== "GET") headers.set(session.header, session.csrf);
  const result = await fetch(path, {
    method, headers, credentials: "same-origin",
    ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
  const isJson = result.headers.get("content-type")?.includes("application/json");
  if (result.redirected || !isJson) {
    throw Object.assign(new Error("Unexpected staging response"), { status: result.status, accessResponse: result.redirected || result.ok });
  }
  const data = await result.json();
  if (!result.ok) throw Object.assign(new Error("Request failed"), { code: data.error, status: result.status });
  return data;
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  status.textContent = "Signing in…";
  const data = new FormData(form);
  const mode = data.get("role");
  try {
    if (mode !== "owner" && mode !== "employee") {
      status.textContent = "Select the assigned staging role.";
      return;
    }
    const base = mode === "owner" ? "/api/auth" : "/public/employee";
    const email = String(data.get("email")).trim();
    if (!email.toLowerCase().endsWith("@example.test")) {
      status.textContent = "Enter the assigned synthetic email ending in @example.test.";
      return;
    }
    const result = await api(base + "/login", {
      method: "POST", body: { email, tenantId: data.get("tenantId"), password: data.get("password") },
    });
    if (!result.csrfToken) {
      status.textContent = "Staging did not return a verified session. Contact the staging operator.";
      return;
    }
    session = { base, csrf: result.csrfToken, header: mode === "owner" ? "x-csrf-token" : "x-staff-csrf" };
    form.reset();
    form.hidden = true;
    signOut.hidden = false;
    if (mode === "owner") {
      const scope = String(data.get("tenantId"));
      await mountOwnerProactiveAttention(document.querySelector("#attention"), {
        request: api,
        getScope: () => session ? scope : "",
        navigate: route => {
          if (route === "people") document.querySelector("#reporting").scrollIntoView({ block: "start" });
          else status.textContent = "This isolated staging page includes the Owner suggestions and employee reporting.";
        },
      });
    }
    status.textContent = await mountEmployeeDailyReporting(document.querySelector("#reporting"), { api, mode })
      ? "" : "Signed in. Reporting could not be loaded.";
  } catch (error) {
    if (session) {
      status.textContent = "Signed in. The staging workspace could not be loaded.";
    } else if (error.accessResponse || [403, 404].includes(error.status)) {
      status.textContent = "Private staging denied this request. Check your Cloudflare Access session and assigned QA account.";
    } else if (error.status === 429) {
      status.textContent = "Too many sign-in attempts. Wait before trying again.";
    } else if ([400, 401].includes(error.status)) {
      status.textContent = "The synthetic credentials were rejected. Check the assigned email, Tenant ID, and password.";
    } else {
      status.textContent = "Staging sign-in is unavailable. Contact the staging operator.";
    }
  } finally {
    button.disabled = false;
  }
});

signOut.addEventListener("click", async () => {
  if (!session) return;
  try {
    await api(session.base + "/logout", { method: "POST", body: {} });
    location.reload();
  } catch {
    status.textContent = "Sign-out could not be verified. Retry before ending the test.";
  }
});
