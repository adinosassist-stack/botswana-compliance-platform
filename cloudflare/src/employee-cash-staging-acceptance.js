const origin = "https://employee-cash-staging.internal";
const managerCash = "/api/employee-self-service/cash";
const staffCash = "/public/employee/cash";
const uuid = /^[0-9a-f-]{36}$/i;

function requireCheck(condition, step) {
  if (!condition) throw new Error(`Employee Cash staging check failed: ${step}`);
}

// Call through a private Worker service binding. All fixture identities must use
// synthetic records and fresh employee IDs provisioned for this acceptance run.
export async function runEmployeeCashStagingAcceptance(service, fixture) {
  const { manager, otherManager, employee, date, reportLocation } = fixture;
  for (const account of [manager, otherManager, employee]) {
    requireCheck(account.email?.endsWith("@example.test") && uuid.test(account.tenantId), "synthetic fixture");
    requireCheck(typeof account.password === "string" && account.password.length >= 12, "fixture password");
  }
  requireCheck(manager.tenantId === employee.tenantId &&
    manager.tenantId !== otherManager.tenantId && uuid.test(employee.id), "fixture isolation");
  requireCheck(/^\d{4}-\d{2}-\d{2}$/.test(date), "fixture report date");

  async function call(method, path, status, session, payload) {
    const headers = new Headers({ origin, accept: "application/json" });
    if (session) {
      headers.set("cookie", session.cookie);
      headers.set(session.csrfHeader, session.csrf);
    }
    if (payload) headers.set("content-type", "application/json");
    const route = `${method} ${path.replace(uuidInPath, "[id]")}`;
    let response;
    try {
      response = await service.fetch(new Request(origin + path, {
        method, headers, body: payload ? JSON.stringify(payload) : undefined,
      }));
    } catch {
      throw new Error(`Employee Cash staging check failed: ${route} service request`);
    }
    if (response.status === 503 && path === "/public/employee/accept") {
      const reason = (await response.clone().json().catch(() => null))?.error;
      if (reason === "employee_cash_staging_password_derivation_failed") {
        requireCheck(false, "employee invitation password derivation failed");
      }
    }
    requireCheck([status].flat().includes(response.status), `${route} HTTP ${response.status}`);
    try {
      return { body: await response.json(), headers: response.headers, status: response.status };
    } catch {
      throw new Error(`Employee Cash staging check failed: ${route} invalid JSON`);
    }
  }

  async function signIn(path, account, cookieName) {
    const { body, headers } = await call("POST", path, 200, null, {
      email: account.email, password: account.password, tenantId: account.tenantId,
    });
    const cookie = headers.get("set-cookie")?.split(";")[0];
    requireCheck(cookie?.startsWith(cookieName + "=") && body.csrfToken, "session and CSRF");
    if (cookieName === "__Host-bw_session") {
      requireCheck(body.user?.role === "manager" && body.user.tenantId === account.tenantId, "manager role");
    }
    return { cookie, csrf: body.csrfToken, csrfHeader: cookieName === "__Host-thebe_staff_session" ? "x-staff-csrf" : "x-csrf-token" };
  }

  const managerSession = await signIn("/api/auth/login", manager, "__Host-bw_session");
  const otherSession = await signIn("/api/auth/login", otherManager, "__Host-bw_session");
  const invitation = await call("POST", "/api/employee-self-service/invitations", 201, managerSession, {
    employeeId: employee.id, email: employee.email,
  });
  requireCheck(typeof invitation.body.link === "string" && URL.canParse(invitation.body.link), "synthetic invitation URL");
  const link = new URL(invitation.body.link);
  const token = new URLSearchParams(link.hash.slice(1)).get("invite");
  requireCheck(link.origin === origin && /^[a-f0-9]{64}$/.test(token ?? ""), "synthetic invitation");
  await call("POST", "/public/employee/accept", 200, null, { token, password: employee.password });
  const staffSession = await signIn("/public/employee/login", employee, "__Host-thebe_staff_session");
  const me = await call("GET", "/public/employee/me", 200, staffSession);
  requireCheck(me.body.employee?.id === employee.id && me.body.tenantId === employee.tenantId, "employee identity");

  const requestKey = crypto.randomUUID();
  const advance = await call("POST", managerCash + "/advances", 201, managerSession, {
    employeeId: employee.id, amountMinor: 10000, occurredOn: date, purpose: "Synthetic cash advance", requestKey,
  });
  requireCheck(advance.body.postedToFinance === false, "advance ledger isolation");
  const expensePayload = {
    amountMinor: 2000, occurredOn: date, purpose: "Synthetic fuel expense", category: "fuel", requestKey: crypto.randomUUID(),
  };
  await call("POST", staffCash + "/expenses", 403, { ...staffSession, csrf: "invalid" }, expensePayload);
  const expense = await call("POST", staffCash + "/expenses", 201, staffSession, expensePayload);
  const replay = await call("POST", staffCash + "/expenses", 200, staffSession, expensePayload);
  requireCheck(uuid.test(expense.body.id) && replay.body.id === expense.body.id && replay.body.replayed === true &&
    expense.body.postedToFinance === false, "expense idempotency and ledger isolation");

  const count = await call("POST", staffCash + "/counts", 201, staffSession, { countedMinor: 8000, reportDate: date });
  requireCheck(uuid.test(count.body.id), "cash count identity");
  const expensePath = managerCash + "/entries/" + expense.body.id + "/review";
  const rejected = await call("POST", expensePath, 409, otherSession, { decision: "approve" });
  requireCheck(rejected.body.error === "cash_review_unavailable_or_already_reviewed", "cross-tenant review denial");
  await call("POST", expensePath, 200, managerSession, { decision: "approve" });
  await call("POST", managerCash + "/counts/" + count.body.id + "/review", 200, managerSession, { decision: "approve" });

  const view = await call("GET", managerCash, 200, managerSession);
  const otherView = await call("GET", managerCash, 200, otherSession);
  requireCheck(view.body.entries.some(row => row.id === expense.body.id && row.status === "approved") &&
    view.body.counts.some(row => row.id === count.body.id && row.status === "approved") &&
    view.body.financePosted === false, "manager reconciliation view");
  requireCheck(!otherView.body.entries.some(row => row.id === expense.body.id) &&
    !otherView.body.counts.some(row => row.id === count.body.id), "cross-tenant read isolation");

  await call("POST", "/public/employee/logout", 200, staffSession);
  if (reportLocation) {
    const reports = "/public/employee/reports";
    const first = await signIn("/public/employee/login", employee, "__Host-thebe_staff_session");
    const initial = await call("GET", reports, 200, first);
    requireCheck(initial.body.assignedLocations.some(location => location.id === reportLocation), "report location grant");
    const input = { locationId: reportLocation, reportDate: initial.body.reportDate, expectedRevision: null, workSummary: "Initial synthetic report" };
    const created = await call("POST", reports, 201, first, input);
    await call("POST", "/public/employee/logout", 200, first);

    const second = await signIn("/public/employee/login", employee, "__Host-thebe_staff_session");
    const persisted = await call("GET", reports, 200, second);
    requireCheck(persisted.body.items.some(row => row.id === created.body.reportId && row.work_summary === input.workSummary && row.revision_count === 0), "report persisted after login");
    const third = await signIn("/public/employee/login", employee, "__Host-thebe_staff_session");
    const summaries = ["Synthetic correction A", "Synthetic correction B"];
    const edits = await Promise.all([second, third].map((session, index) =>
      call("POST", reports, [200, 409], session, { ...input, expectedRevision: 0, workSummary: summaries[index] })));
    const winner = edits.findIndex(edit => edit.status === 200);
    requireCheck(winner >= 0 && edits[1 - winner].status === 409 && edits[winner].body.revision === 1, "one correction and one revision conflict");
    const final = await call("GET", reports, 200, second);
    requireCheck(final.body.items.filter(row => row.id === created.body.reportId && row.work_summary === summaries[winner] && row.revision_count === 1).length === 1, "winning revision persisted");
    await call("POST", "/public/employee/logout", 200, second);
    await call("POST", "/public/employee/logout", 200, third);
  }
  await call("POST", "/api/auth/logout", 200, managerSession);
  await call("POST", "/api/auth/logout", 200, otherSession);
  return { result: "PASS", employeeSession: true, managerSession: true, cashFlow: true, tenantIsolation: true, ...(reportLocation ? { reportPersistence: true, reportConcurrency: true } : {}) };
}

const uuidInPath = /\/[0-9a-f-]{36}(?=\/)/gi;
