import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import browserEntry from "../cloudflare/src/company-logo-browser-staging-entry.js";
import authEntry from "../cloudflare/src/company-logo-browser-staging-auth-entry.js";
import { seedCompanyLogoBrowserFixtures } from "../cloudflare/src/company-logo-browser-staging-fixtures.js";

const origin = "https://company-logo-staging.thebedesk.com";

export async function qualifyCompanyLogoOwnerSignIn(database, fixtures, passwords) {
  const sqlite = new DatabaseSync(":memory:");
  try {
    sqlite.exec("PRAGMA foreign_keys=ON; CREATE TABLE tenants(id TEXT PRIMARY KEY, name TEXT NOT NULL);");
    for (const path of [
      "../cloudflare/staging/company-logo-browser-authentication.sql",
      "../cloudflare/staging/company-logo-browser-auth-rate-limits.sql",
      "../cloudflare/migrations/20261119_company_logo_private_storage.sql",
    ]) {
      sqlite.exec(readFileSync(new URL(path, import.meta.url), "utf8"));
    }
    const DB = {
      prepare(query) {
        const statement = sqlite.prepare(query);
        const bind = (...params) => ({
          first: async () => statement.get(...params) ?? null,
          all: async () => ({ results: statement.all(...params) }),
          run: async () => ({ success: true, meta: statement.run(...params) }),
        });
        return { ...bind(), bind };
      },
      async batch(statements) {
        sqlite.exec("BEGIN");
        try {
          for (const statement of statements) await statement.run();
          sqlite.exec("COMMIT");
        } catch (error) {
          sqlite.exec("ROLLBACK");
          throw error;
        }
      },
    };
    const env = {
      APP_ENV: "staging",
      LOGO_STAGING_D1_ID: database,
      LOGO_STAGING_BUCKET: "bw-company-logo-private-staging",
      THEBE_COMPANY_LOGO_ENABLED: "true",
      LOGO_BROWSER_STAGING_EXPIRES_AT: new Date(Date.now() + 300_000).toISOString(),
      LOGO_BROWSER_STAGING_TENANTS: fixtures.map(fixture => fixture.tenantId).join(","),
      LOGO_BROWSER_STAGING_USERS: fixtures.map(fixture => fixture.userId).join(","),
      PUBLIC_APP_URL: origin,
      PUBLIC_ORIGIN: origin,
      SESSION_SECRET: randomBytes(32).toString("hex"),
      PUBLIC_RATE_LIMITER: { limit: async () => ({ success: true }) },
      ASSETS: {},
      COMPANY_LOGOS: {},
      DB,
    };
    let authStatus;
    env.STAGING_AUTH = {
      async fetch(request) {
        const response = await authEntry.fetch(request, env);
        authStatus = response.status;
        return response;
      },
    };
    await seedCompanyLogoBrowserFixtures(env, fixtures);
    for (const [index, fixture] of fixtures.entries()) {
      authStatus = undefined;
      const login = await browserEntry.fetch(new Request(origin + "/api/auth/login", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({
          email: "company-logo-" + fixture.userId + "@example.test",
          password: passwords[index],
        }),
      }), env);
      if (login.status !== 200) {
        throw new Error(`Owner ${index + 1} login failed (auth worker HTTP ${authStatus ?? "not reached"})`);
      }
      const cookie = login.headers.get("set-cookie")?.split(";")[0];
      assert.ok(cookie?.startsWith("__Host-bw_session="), "Session cookie missing");
      const session = await browserEntry.fetch(new Request(origin + "/api/auth/me", {
        headers: { cookie },
      }), env);
      if (session.status !== 200) throw new Error(`Owner ${index + 1} session lookup failed`);
      const { user } = await session.json();
      assert.deepEqual([user.id, user.tenantId, user.role], [fixture.userId, fixture.tenantId, "owner"]);
    }
    assert.equal(sqlite.prepare("SELECT count(*) AS count FROM sessions").get().count, fixtures.length);
    assert.equal(sqlite.prepare("PRAGMA foreign_key_check").all().length, 0);
  } finally {
    sqlite.close();
  }
}
