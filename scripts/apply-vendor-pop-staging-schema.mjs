import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

export const DATABASE = "812f9021-890b-41e6-8fa1-6001f90a9b53";
export const DATABASE_NAME = "bw-compliance-os-pop-staging";
export const SCHEMA_SHA256 = "b9a39e3caede4c27b2eeb5bd1309dd0f68e6a726acd0c5fdefa300e9511ce47d";
const repository = "adinosassist-stack/botswana-compliance-platform";
const account = "ddd23cab31928a4bb3d4998df9b26d1d";
const schemaPath = new URL("../db/drafts/vendor-retail-phase0.sql", import.meta.url);
const prerequisites = {
  memberships: ["tenant_id", "user_id", "role", "status"],
  operating_locations: ["tenant_id", "id", "active", "name"],
  finance_customers: ["tenant_id", "id", "status"],
  finance_invoices: ["tenant_id", "id", "customer_id", "total_minor", "currency", "status"],
};
const vendorName = /^vendor_retail_/;
const hash = value => createHash("sha256").update(value).digest("hex");
const inventorySql = "SELECT type,name,tbl_name,sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT IN ('_cf_KV','_cf_METADATA') ORDER BY type,name";
const fingerprint = rows => hash(JSON.stringify(rows.map(row => [row.type, row.name, row.tbl_name, row.sql])));

export function qualifyVendorSchema(sql) {
  assert.equal(hash(sql), SCHEMA_SHA256, "reviewed SQL digest changed");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(sql);
    const rows = db.prepare(inventorySql).all();
    assert.equal(rows.length, 8);
    assert.ok(rows.every(row => vendorName.test(row.name)));
    return fingerprint(rows);
  } finally {
    db.close();
  }
}

function checkIdentity(identity) {
  assert.equal(identity.uuid, DATABASE);
  assert.equal(identity.name, DATABASE_NAME);
}

async function preflight({ read, write, verifyMain }) {
  await verifyMain();
  checkIdentity(await read(""));
  checkIdentity(await write(""));
  for (const [table, required] of Object.entries(prerequisites)) {
    const columns = (await read("/query", "PRAGMA table_info("+table+")")).map(row => row.name);
    assert.ok(required.every(name => columns.includes(name)), "required POP columns are missing");
  }
  const before = await read("/query", inventorySql);
  assert.ok(!before.some(row => vendorName.test(row.name)), "vendor schema already exists");
  assert.deepEqual(await read("/query", "PRAGMA quick_check"), [{ quick_check: "ok" }]);
  return fingerprint(before);
}

export async function prepareVendorSchema(options) {
  qualifyVendorSchema(options.sql);
  const baseline = await preflight(options);
  const { bookmark } = await options.read("/time_travel/bookmark");
  assert.ok(typeof bookmark === "string" && bookmark.length > 0 && bookmark.length <= 1024);
  await options.verifyMain();
  return { database: DATABASE, sqlSha256: SCHEMA_SHA256, baseline, bookmark,
    sourceSha: options.sourceSha, runId: options.runId };
}

export async function applyVendorSchema(options, receipt) {
  const expected = qualifyVendorSchema(options.sql);
  assert.equal(receipt.database, DATABASE);
  assert.equal(receipt.sqlSha256, SCHEMA_SHA256);
  assert.equal(receipt.sourceSha, options.sourceSha);
  assert.equal(receipt.runId, options.runId);
  assert.match(receipt.baseline, /^[a-f0-9]{64}$/);
  assert.ok(typeof receipt.bookmark === "string" && receipt.bookmark.length > 0 && receipt.bookmark.length <= 1024);
  assert.equal(await preflight(options), receipt.baseline, "POP staging inventory changed after receipt");
  await options.verifyMain();
  await options.write("/query", options.sql);
  const after = await options.read("/query", inventorySql);
  const vendor = after.filter(row => vendorName.test(row.name));
  assert.equal(fingerprint(vendor), expected, "Vendor schema readback mismatch");
  assert.equal(fingerprint(after.filter(row => !vendorName.test(row.name))), receipt.baseline, "POP objects changed");
  for (const table of ["vendor_retail_events", "vendor_retail_lines", "vendor_retail_products"]) {
    assert.deepEqual(await options.read("/query", "SELECT COUNT(*) AS n FROM "+table), [{ n: 0 }]);
  }
  assert.deepEqual(await options.read("/query", "PRAGMA quick_check"), [{ quick_check: "ok" }]);
  await options.verifyMain();
  return { stagingOnly: true, objects: vendor.length, rows: 0 };
}

async function cf(token, path, sql) {
  const res = await fetch("https://api.cloudflare.com/client/v4/accounts/"+account+"/d1/database/"+DATABASE+path, {
    method: sql === undefined ? "GET" : "POST",
    headers: { authorization: "Bearer "+token, "content-type": "application/json" },
    ...(sql === undefined ? {} : { body: JSON.stringify({ sql }) }),
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  assert.ok(res.ok, "Cloudflare HTTP "+res.status);
  const data = await res.json();
  assert.equal(data.success, true);
  if (sql === undefined) return data.result;
  assert.ok(Array.isArray(data.result) && data.result.length && data.result.every(item => item.success === true));
  return data.result.flatMap(item => item.results ?? []);
}

async function run() {
  const env = process.env;
  const mode = process.argv[2];
  const sql = readFileSync(schemaPath, "utf8");
  if (mode === "qualify") {
    qualifyVendorSchema(sql);
    console.log("Vendor draft digest and eight schema objects verified offline");
    return;
  }
  assert.ok(mode === "prepare" || mode === "apply");
  assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(env.GITHUB_REPOSITORY, repository);
  assert.equal(env.GITHUB_REF, "refs/heads/main");
  assert.equal(env.GITHUB_ACTOR, "adinosassist-stack");
  assert.equal(env.GITHUB_TRIGGERING_ACTOR, "adinosassist-stack");
  assert.equal(env.GITHUB_RUN_ATTEMPT, "1");
  assert.match(env.GITHUB_SHA ?? "", /^[a-f0-9]{40}$/);
  assert.equal(env.GITHUB_SHA, env.EXPECTED_SHA);
  assert.match(env.GITHUB_RUN_ID ?? "", /^[1-9][0-9]*$/);
  assert.equal(env.AUTHORIZATION, "APPLY_VENDOR_SCHEMA_TO_POP_STAGING_ONLY");
  assert.equal(env.RECOVERY_ACCEPTANCE, "ACCEPT_VENDOR_POP_STAGING_RECOVERY");
  assert.equal(env.EXPECTED_DATABASE_ID, DATABASE);
  assert.equal(env.EXPECTED_SCHEMA_SHA256, SCHEMA_SHA256);
  const readToken = env.VENDOR_POP_STAGING_D1_READ_TOKEN;
  const writeToken = env.VENDOR_POP_STAGING_D1_WRITE_TOKEN;
  assert.ok(readToken && writeToken && readToken !== writeToken);
  assert.ok(env.GITHUB_TOKEN && env.RUNNER_TEMP);
  const verifyMain = async () => {
    const res = await fetch("https://api.github.com/repos/"+repository+"/branches/main", {
      headers: { authorization: "Bearer "+env.GITHUB_TOKEN },
      redirect: "error", signal: AbortSignal.timeout(15000),
    });
    assert.ok(res.ok);
    assert.equal((await res.json()).commit.sha, env.GITHUB_SHA);
  };
  const options = {
    sql, sourceSha: env.GITHUB_SHA, runId: env.GITHUB_RUN_ID, verifyMain,
    read: (path, statement) => cf(readToken, path, statement),
    write: (path, statement) => {
      assert.ok((path === "" && statement === undefined) ||
        (mode === "apply" && path === "/query" && statement === sql));
      return cf(writeToken, path, statement);
    },
  };
  const file = join(env.RUNNER_TEMP, "vendor-pop-staging-recovery.json");
  if (mode === "prepare") {
    const receipt = await prepareVendorSchema(options);
    writeFileSync(file, JSON.stringify(receipt)+"\n", { flag: "wx", mode: 0o600 });
    console.log("Vendor POP staging recovery receipt prepared");
  } else {
    console.log(JSON.stringify(await applyVendorSchema(options, JSON.parse(readFileSync(file, "utf8")))));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await run();
  } catch {
    console.error("Vendor POP staging qualification or apply failed. Preserve recovery evidence and inspect before any retry.");
    process.exitCode = 1;
  }
}
