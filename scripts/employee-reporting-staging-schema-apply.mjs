import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { ACCOUNT, verifyRemote } from "./employee-self-service-protected-bootstrap-guard.mjs";
import { STAGING_D1 } from "./employee-self-service-staging-preflight.mjs";

const sql = ["015_v73_daily_operations_reporting.sql", "040_v78_authorization_reporting_concurrency.sql"]
  .map(file => readFileSync(new URL("../cloudflare/migrations/" + file, import.meta.url), "utf8")).join("\n") + `
CREATE TABLE audit_chain_state(tenant_id TEXT PRIMARY KEY,last_event_id TEXT,last_hash TEXT,event_count INTEGER,updated_at TEXT);
CREATE TABLE audit_events(id INTEGER PRIMARY KEY AUTOINCREMENT,tenant_id TEXT NOT NULL,actor_user_id TEXT,event_type TEXT NOT NULL,entity_type TEXT,entity_id TEXT,event_data TEXT NOT NULL DEFAULT '{}',occurred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,tenant_seq INTEGER,prev_hash TEXT,event_hash TEXT,integrity_version INTEGER,write_source TEXT,UNIQUE(tenant_id,tenant_seq));
`;
const entitlementSql = `CREATE TABLE subscriptions(tenant_id TEXT PRIMARY KEY REFERENCES tenants(id), plan TEXT NOT NULL, status TEXT NOT NULL);
CREATE TABLE entitlement_overrides(tenant_id TEXT NOT NULL REFERENCES tenants(id), feature_key TEXT NOT NULL, enabled INTEGER, limit_value INTEGER, expires_at TEXT, PRIMARY KEY(tenant_id,feature_key));
CREATE TABLE plan_entitlements(plan TEXT NOT NULL, feature_key TEXT NOT NULL, enabled INTEGER NOT NULL, limit_value INTEGER, PRIMARY KEY(plan,feature_key));
`;
const ownerDailyAuthorization = "APPLY_EMPLOYEE_OWNER_DAILY_STAGING_SCHEMA";
const ownerDailySql = [
  "../cloudflare/staging/employee-owner-authentication-CANDIDATE.sql",
  "../cloudflare/migrations/20261209_employee_daily_cash_reports.sql",
].map(file => readFileSync(new URL(file, import.meta.url), "utf8")).join("\n");
const dailyObjects = [...ownerDailySql.matchAll(/CREATE (?:TABLE|INDEX|TRIGGER) IF NOT EXISTS ([a-z_]+)/g)]
  .map(match => match[1]).sort();
const suggestionAuthorization = "APPLY_EMPLOYEE_OWNER_SUGGESTION_STAGING_SCHEMA";
const pinAuthorization = "APPLY_EMPLOYEE_REPORTING_PIN_STAGING_SCHEMA";
const pinSql = readFileSync(new URL("../cloudflare/migrations/20261216_employee_reporting_cash_pin.sql", import.meta.url), "utf8");
function suggestionSchema() {
  const canonical = readFileSync(new URL("../cloudflare/schema.sql", import.meta.url), "utf8");
  const outbox = canonical.match(/CREATE TABLE IF NOT EXISTS notification_outbox\([\s\S]*?CREATE INDEX IF NOT EXISTS notification_outbox_due_idx[^;]+;/)?.[0];
  const delivery = readFileSync(new URL("../cloudflare/migrations/018_v76_whatsapp_notifications.sql", import.meta.url), "utf8");
  const outboxUpdates = delivery.match(/ALTER TABLE notification_outbox ADD COLUMN dedupe_key[\s\S]*?ON notification_outbox\(status,processing_at\);/)?.[0];
  assert.ok(outbox && outboxUpdates, "Canonical notification outbox SQL missing");
  const memory = readFileSync(new URL("../cloudflare/migrations/057_v157_business_memory_money_intelligence.sql", import.meta.url), "utf8");
  return [outbox, outboxUpdates, memory].join("\n");
}
const digest = value => createHash("sha256").update(value).digest("hex");
const base = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${STAGING_D1}`;
const objects = ["audit_chain_state", "audit_events", "daily_employee_reports", "daily_employee_reports_revision_snapshot",
  "daily_operations_summaries", "daily_report_revisions", "daily_report_revisions_report_revision_uq",
  "daily_reporting_exceptions", "daily_reporting_settings", "employee_reporting_access", "operating_locations"].sort();
const entitlementObjects = ["entitlement_overrides", "plan_entitlements", "subscriptions"];
const inspect = names => "SELECT name FROM sqlite_master WHERE name IN (" + names.map(name => "'" + name + "'").join(",") + ") ORDER BY name; PRAGMA foreign_key_check";

async function request(path, token, sql) {
  const response = await fetch(base + path, {
    method: sql ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: sql ? JSON.stringify({ sql }) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  assert.ok(response.ok, `Isolated staging D1 HTTP ${response.status}`);
  const data = await response.json();
  assert.equal(data.success, true);
  if (sql) assert.ok(Array.isArray(data.result) && data.result.length && data.result.every(item => item.success === true));
  return data.result;
}

let phase = "validate_inputs";

async function apply(env) {
  const entitlements = env.MIGRATION_AUTHORIZATION === "APPLY_EMPLOYEE_REPORTING_STAGING_ENTITLEMENTS";
  const ownerDaily = env.MIGRATION_AUTHORIZATION === ownerDailyAuthorization;
  const suggestions = env.MIGRATION_AUTHORIZATION === suggestionAuthorization;
  const pin = env.MIGRATION_AUTHORIZATION === pinAuthorization;
  assert.ok(pin || suggestions || ownerDaily || entitlements || env.MIGRATION_AUTHORIZATION === "APPLY_EMPLOYEE_REPORTING_STAGING_SCHEMA");
  const sqlToApply = pin ? pinSql : suggestions ? suggestionSchema() : ownerDaily ? ownerDailySql : entitlements ? entitlementSql : sql;
  const expectedObjects = pin ? ["employee_report_cash_pin_account_reset", "employee_report_cash_pin_insert_revoke", "employee_report_cash_pin_update_revoke", "employee_report_cash_pins"] : suggestions
    ? [...sqlToApply.matchAll(/CREATE (?:UNIQUE )?(?:TABLE|INDEX|TRIGGER) IF NOT EXISTS ([a-z_]+)/g)].map(match => match[1]).sort()
    : ownerDaily ? dailyObjects : entitlements ? entitlementObjects : objects;
  const checksum = digest(sqlToApply);
  assert.equal(env.RECOVERY_ACCEPTANCE, "ACCEPT_STAGING_TIME_TRAVEL_RECOVERY");
  assert.equal(env.EXPECTED_DATABASE_ID, STAGING_D1);
  assert.equal(env.EXPECTED_MIGRATION_SHA256, checksum);
  if (ownerDaily || suggestions || pin) assert.equal(env.OWNER_DAILY_RECOVERY, "REMOTE_EMPLOYEE_D1_RECOVERY_REHEARSED");
  const read = env.STAFF_STAGING_CLOUDFLARE_TOKEN;
  const write = env.STAFF_STAGING_D1_WRITE_TOKEN;
  assert.ok(read, "employee_reporting_read_token_missing");
  assert.ok(write, "employee_reporting_write_token_missing");
  phase = "verify_protected_environment_and_database";
  await verifyRemote({ ...env, DEPLOY_MODE: "preflight", AUTHORIZATION: "PREFLIGHT_ONLY" }, {
    verifyWorker({ status, body }) {
      phase = "verify_worker_binding";
      assert.equal(status, 200);
      assert.equal(body.success, true);
      assert.deepEqual(body.result.bindings.filter(item => item.type === "d1").map(item => [item.name, item.id]), [["DB", STAGING_D1]]);
      assert.equal(body.result.bindings.find(item => item.name === "APP_ENV")?.text, "staging");
    },
  });
  phase = "inspect_database_baseline";
  if (entitlements) {
    const reporting = await request("/query", read, inspect(objects));
    assert.deepEqual(reporting.map(item => item.results.map(row => row.name)), [objects, []]);
  }
  if (ownerDaily) {
    const dependencies = await request("/query", read, "SELECT name, sql FROM sqlite_schema WHERE type='table' AND sql IS NOT NULL ORDER BY name");
    const inbound = dependencies[0].results.filter(row =>
      /\bREFERENCES\s+["`\[]?(?:memberships|sessions)\b/i.test(row.sql));
    assert.deepEqual(inbound.map(row => row.name), ["sessions"]);
  }
  if (suggestions) {
    const daily = await request("/query", read, inspect(dailyObjects));
    assert.deepEqual(daily.map(item => item.results.map(row => row.name)), [dailyObjects, []]);
  }
  if (pin) {
    const dependencies = await request("/query", read, inspect(["employee_portal_accounts", "employee_portal_sessions", "employee_reporting_access", "employee_daily_cash_reports", "employees", "operating_locations"]));
    assert.deepEqual(dependencies.map(item => item.results.map(row => row.name)), [["employee_daily_cash_reports", "employee_portal_accounts", "employee_portal_sessions", "employee_reporting_access", "employees", "operating_locations"], []]);
  }
  const before = await request("/query", read, inspect(expectedObjects));
  assert.deepEqual(before.map(item => item.results), [[], []]);
  const cash = await request("/query", read, "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('employee_cash_counts','employee_cash_entries','employee_cash_events') ORDER BY name");
  assert.deepEqual(cash[0].results.map(row => row.name), ["employee_cash_counts", "employee_cash_entries", "employee_cash_events"]);
  phase = "verify_time_travel_bookmark";
  const recoveryTimestamp = new Date().toISOString();
  const recovery = await request("/time_travel/bookmark", read);
  assert.ok(typeof recovery.bookmark === "string" && recovery.bookmark.length);
  console.log(JSON.stringify({ phase: "before_write", recoveryTimestamp, database: STAGING_D1, checksum }));
  phase = "apply_reviewed_schema";
  // Submit the complete reviewed bundle as a single D1 SQL batch.
  await request("/query", write, sqlToApply);
  phase = "verify_schema_after_apply";
  const after = await request("/query", read, inspect(expectedObjects));
  assert.deepEqual(after.map(item => item.results.map(row => row.name)), [expectedObjects, []]);
  if (ownerDaily) {
    const auth = await request("/query", read, "SELECT name, sql FROM sqlite_schema WHERE name IN ('memberships','sessions','employee_owner_auth_empty_guard') ORDER BY name");
    assert.deepEqual(auth[0].results.map(row => row.name), ["memberships", "sessions"]);
    assert.ok(auth[0].results.every(row => /CHECK\s*\(\s*role\s*=\s*'owner'\s*\)/i.test(row.sql)));
  }
  console.log(JSON.stringify({ phase: "verified", database: STAGING_D1, checksum, sourceSha: env.EXPECTED_MAIN_SHA }));
}

try {
  if (process.argv[2] === "--checksum") console.log(digest(sql));
  else if (process.argv[2] === "--pin-checksum") console.log(digest(pinSql));
  else if (process.argv[2] === "--owner-suggestion-checksum") console.log(digest(suggestionSchema()));
  else if (process.argv[2] === "--owner-daily-checksum") console.log(digest(ownerDailySql));
  else if (process.argv[2] === "--entitlement-checksum") console.log(digest(entitlementSql));
  else await apply(process.env);
} catch (error) {
  const message = error?.message ?? "";
  const reason = /^(?:Isolated staging D1 HTTP \d{3}|employee_(?:staging|reporting)_[a-z0-9_]+(?:_TOKEN)?|employee_staging_github_evidence_unavailable: (?:main branch|protected environment|deployment branch policies) \(HTTP \d{3}\))$/.test(message)
    ? message : "verification_failed";
  console.error(JSON.stringify({ phase, reason }));
  process.exitCode = 1;
}
