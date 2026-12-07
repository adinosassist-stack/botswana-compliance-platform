import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

import { splitSqliteMigrationStatements } from "../scripts/sqlite-migration-statements.mjs";

const origin = "https://paye-regulatory-staging.example.test";
const secret = "synthetic-paye-session-secret-local-only";

test("PAYE staging Worker authenticates, persists and materializes a payment month once", async t => {
  const { outputFiles: [bundle] } = await build({
    entryPoints: ["cloudflare/src/regulatory-paye-private-staging-entry.js"],
    bundle: true, write: false, format: "esm", platform: "neutral", external: ["node:*"],
  });
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: bundle.text, compatibilityDate: "2026-09-03",
    compatibilityFlags: ["nodejs_compat"], d1Databases: { DB: "paye-http-synthetic" },
    bindings: {
      APP_ENV: "staging", PAYE_CONFIRMATION_STAGING_ENABLED: "true",
      PAYE_SCHEDULER_STAGING_ENABLED: "true", PUBLIC_ORIGIN: origin, PUBLIC_APP_URL: origin,
      SESSION_SECRET: secret, AUDIT_INTEGRITY_SECRET: "synthetic-paye-audit-secret",
    },
  }));
  t.after(() => runtime.dispose());
  const db = await runtime.getD1Database("DB");
  for (const path of ["../cloudflare/schema.sql", "../cloudflare/migrations/072_paye_payment_month_confirmations.sql"]) {
    const schema = readFileSync(new URL(path, import.meta.url), "utf8");
    const statements = splitSqliteMigrationStatements(schema);
    for (let index = 0; index < statements.length; index += 50) {
      await db.batch(statements.slice(index, index + 50).map(sql => db.prepare(sql)));
    }
  }
  const {qualifyPrivatePaye} = await import("../cloudflare/src/regulatory-paye-private-staging-caller.js");
  const result = await qualifyPrivatePaye({
    APP_ENV: "staging", DB: db, SESSION_SECRET: secret,
    TARGET: {fetch: request => runtime.dispatchFetch(request.url, request)},
  });
  assert.deepEqual(result, {
    paymentMonth: "2026-10", dueDate: "2026-11-16", confirmations: 1, obligations: 1, tenantIsolation: true,
  });
  for (const table of ["tenants", "users", "sessions", "memberships", "app_state", "regulatory_rules",
    "paye_payment_month_confirmations", "audit_events", "audit_chain_state", "compliance_obligations",
    "statutory_deadline_runs"]) {
    assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM " + table).first()).count, 0, table);
  }
});
