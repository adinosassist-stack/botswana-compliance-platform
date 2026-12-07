const origin = "https://paye-regulatory-staging.example.test";
const calendar = "/api/statutory-calendar";
const month = "2026-10";
const expectedDueDate = "2026-11-16";
const ruleId = "paye-hosted-acceptance-synthetic-rule";

function check(condition, reason) {
  if (!condition) throw new Error(reason);
}

async function sessionHash(secret, token) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret),
    {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(token));
  return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function qualifyPrivatePaye({DB: db, TARGET: target, SESSION_SECRET: secret, APP_ENV: environment}) {
  check(environment === "staging" && typeof secret === "string" && secret.length >= 32,
    "qualification_not_configured");
  const actors = await Promise.all([1, 2].map(async () => {
    const id = crypto.randomUUID();
    const token = crypto.randomUUID();
    return {id, token, csrf: crypto.randomUUID(), hash: await sessionHash(secret, token)};
  }));
  const setup = await db.batch([
    db.prepare(`INSERT INTO regulatory_rules(id,rule_key,title,summary,status,effective_from,applicability_json,action_json)
      VALUES (?, 'bw.burs.paye.remittance.deadline',
        CASE WHEN NOT EXISTS (SELECT 1 FROM tenants)
               AND NOT EXISTS (SELECT 1 FROM regulatory_rules)
             THEN 'Synthetic PAYE acceptance' ELSE NULL END,
        'Temporary staging fixture', 'published', '2026-07-01', ?, ?)`).bind(
      ruleId, JSON.stringify({requiresEmployer: true, requiresPaye: true}),
      JSON.stringify({operationalization: "monthly_end_plus_days", dueDaysAfterPeriodEnd: 14}),
    ),
    ...actors.flatMap(({id, hash, csrf}) => [
      db.prepare("INSERT INTO tenants(id,name) VALUES (?, 'Synthetic PAYE acceptance')").bind(id),
      db.prepare("INSERT INTO users(id,email,onboarding_complete) VALUES (?,?,1)").bind(id, id + "@example.invalid"),
      db.prepare("INSERT INTO memberships(tenant_id,user_id,role) VALUES (?,?,'owner')").bind(id, id),
      db.prepare("INSERT INTO app_state(tenant_id,state_json) VALUES (?,?)")
        .bind(id, JSON.stringify({employee_count: 1, paye_registered: true})),
      db.prepare(`INSERT INTO sessions(token_hash,user_id,tenant_id,role,csrf_token,expires_at)
        VALUES (?,?,?,'owner',?,datetime('now','+10 minutes'))`).bind(hash, id, id, csrf),
    ]),
  ]);
  check(setup.every(result => result.success), "fixture_setup_failed");
  try {
    const request = (path, actor, method = "GET", body) => target.fetch(new Request(origin + path, {
      method,
      headers: {
        origin, "content-type": "application/json",
        ...(actor ? {cookie: "__Host-bw_session=" + actor.token, "x-csrf-token": actor.csrf} : {}),
      },
      ...(body ? {body: JSON.stringify(body)} : {}),
    }));
    const confirm = actor => request(calendar + "/paye-confirmation", actor, "POST", {paymentMonth: month});
    const [owner, other] = actors;
    check((await request("/api/auth/register", owner, "POST")).status === 404, "unrelated_route_allowed");
    check((await confirm()).status === 401, "anonymous_confirmation_allowed");
    const original = await confirm(owner);
    check(original.status === 200, "confirmation_failed");
    const {confirmation} = await original.json();
    check(confirmation?.payment_month === month && confirmation.confirmed_by === owner.id, "wrong_confirmation");
    const retry = await confirm(owner);
    check(retry.status === 200, "confirmation_retry_failed");
    const repeated = (await retry.json()).confirmation;
    check(repeated?.confirmed_at === confirmation.confirmed_at && repeated.confirmed_by === owner.id,
      "confirmation_retry_changed_record");
    const counts = await db.prepare(`SELECT
      (SELECT COUNT(*) FROM paye_payment_month_confirmations WHERE tenant_id IN (?,?)) AS confirmations,
      (SELECT COUNT(*) FROM audit_events WHERE tenant_id IN (?,?) AND event_type='PAYE_PAYMENT_MONTH_CONFIRMED') AS audit_events`)
      .bind(owner.id, other.id, owner.id, other.id).first();
    check(counts?.confirmations === 1 && counts.audit_events === 1, "confirmation_not_persisted_once");
    for (const [actor, expected] of [[owner, 1], [owner, 0], [other, 0]]) {
      const response = await request(calendar + "/recalculate", actor, "POST");
      check(response.status === 200 && (await response.json()).obligationsCreated === expected,
        "recalculation_count_mismatch");
    }
    const ownerCalendar = await request(calendar, owner);
    const otherCalendar = await request(calendar, other);
    check(ownerCalendar.status === 200 && otherCalendar.status === 200, "calendar_read_failed");
    const own = (await ownerCalendar.json()).obligations;
    const unrelated = (await otherCalendar.json()).obligations;
    check(own?.length === 1 && own[0].period_key === month && own[0].due_at === expectedDueDate &&
      unrelated?.length === 0, "deadline_or_tenant_isolation_failed");
    return {paymentMonth: month, dueDate: expectedDueDate, confirmations: 1, obligations: 1, tenantIsolation: true};
  } finally {
    const ids = actors.map(actor => actor.id);
    const cleanup = await db.batch([
      db.prepare("DELETE FROM audit_events WHERE tenant_id IN (?,?)").bind(...ids),
      db.prepare("DELETE FROM audit_chain_state WHERE tenant_id IN (?,?)").bind(...ids),
      db.prepare("DELETE FROM tenants WHERE id IN (?,?)").bind(...ids),
      db.prepare("DELETE FROM users WHERE id IN (?,?)").bind(...ids),
      db.prepare("DELETE FROM regulatory_rules WHERE id=?").bind(ruleId),
    ]);
    check(cleanup.every(result => result.success), "fixture_cleanup_failed");
  }
}

export default {
  async scheduled(event, env) {
    const minute = Number(env.QUALIFICATION_MINUTE_MS);
    if (!Number.isSafeInteger(minute) || minute <= 0 || minute % 60000 !== 0 ||
        event.scheduledTime < minute || event.scheduledTime >= minute + 60000) return;
    const receipt = await qualifyPrivatePaye(env);
    console.log(JSON.stringify({event: "paye_hosted_acceptance", ...receipt, fixturesRemoved: true}));
  },
};
