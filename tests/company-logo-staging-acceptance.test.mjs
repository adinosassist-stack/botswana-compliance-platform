import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { verifyPrivateCompanyLogoStorage } from "../cloudflare/src/company-logo-staging-acceptance.js";

function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE tenants(id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);");
  sqlite.exec(readFileSync(new URL("../cloudflare/migrations/20261119_company_logo_private_storage.sql", import.meta.url), "utf8"));
  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      const bind = (...params) => ({
        first: async () => statement.get(...params),
        run: async () => ({ success: true, meta: statement.run(...params) }),
      });
      return { ...bind(), bind };
    },
    batch: statements => Promise.all(statements.map(statement => statement.run())),
  };
  const objects = new Map();
  const bucket = {
    put: async (key, bytes) => objects.set(key, bytes),
    get: async key => {
      const bytes = objects.get(key);
      return bytes ? { size: bytes.length, arrayBuffer: async () => bytes.slice().buffer } : null;
    },
    delete: async key => objects.delete(key),
    list: async ({ prefix }) => ({ truncated: false,
      objects: [...objects.keys()].filter(key => key.startsWith(prefix)).map(key => ({ key })),
    }),
  };
  const env = { APP_ENV: "staging", LOGO_STAGING_D1_ID: "5373c42d-940f-4dcc-9f1e-32acebfd0f1b",
    LOGO_STAGING_BUCKET: "bw-company-logo-private-staging", DB: db, COMPANY_LOGOS: bucket };
  return { sqlite, env, bucket, objects };
}

test("synthetic logo persists, reloads, remains tenant-scoped, and is removed", async () => {
  const { sqlite, env, objects } = fixture();
  try {
    assert.deepEqual(await verifyPrivateCompanyLogoStorage(env),
      { storage: "PASS", settingsReload: "PASS", tenantIsolation: "PASS", cleanup: "PASS" });
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM tenants").get().n, 0);
    assert.equal(objects.size, 0);
  } finally {
    sqlite.close();
  }
});

test("an object written before a failed response is still removed", async () => {
  const { sqlite, env, bucket, objects } = fixture();
  try {
    const write = bucket.put;
    bucket.put = async (...args) => { await write(...args); throw new Error("mock failed response"); };
    await assert.rejects(verifyPrivateCompanyLogoStorage(env), /mock failed response/);
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM tenants").get().n, 0);
    assert.equal(objects.size, 0);
  } finally {
    sqlite.close();
  }
});
