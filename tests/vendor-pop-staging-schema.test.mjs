import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {test} from "node:test";
import {
  applyVendorSchema, prepareVendorSchema, qualifyVendorSchema, DATABASE, DATABASE_NAME,
} from "../scripts/apply-vendor-pop-staging-schema.mjs";

const sql = readFileSync(new URL("../db/drafts/vendor-retail-phase0.sql", import.meta.url), "utf8");

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE memberships(tenant_id TEXT,user_id TEXT,role TEXT,status TEXT);
    CREATE TABLE operating_locations(tenant_id TEXT,id TEXT,active INTEGER,name TEXT);
    CREATE TABLE finance_customers(tenant_id TEXT,id TEXT,status TEXT);
    CREATE TABLE finance_invoices(tenant_id TEXT,id TEXT,customer_id TEXT,total_minor INTEGER,currency TEXT,status TEXT);
    INSERT INTO memberships VALUES('existing','owner','owner','active');
  `);
  const identity = {uuid: DATABASE, name: DATABASE_NAME};
  let writes = 0;
  const options = {
    sql, sourceSha: "a".repeat(40), runId: "1",
    verifyMain: async () => {},
    async read(path, statement) {
      if (!path) return identity;
      if (path === "/time_travel/bookmark") return {bookmark: "synthetic-recovery"};
      assert.equal(path, "/query");
      return db.prepare(statement).all().map(row => ({...row}));
    },
    async write(path, statement) {
      if (!path) return identity;
      assert.equal(path, "/query");
      assert.equal(statement, sql);
      writes++;
      db.exec(statement);
    },
  };
  return {db, options, identity, writes: () => writes};
}

test("the reviewed schema is pinned to the exact digest", () => {
  assert.match(qualifyVendorSchema(sql), /^[a-f0-9]{64}$/);
  assert.throws(() => qualifyVendorSchema(sql+"\n"));
});

test("a recovery receipt permits one isolated write with exact readback and no existing-object drift", async t => {
  const f = fixture(t);
  const receipt = await prepareVendorSchema(f.options);
  assert.equal(f.writes(), 0);
  assert.deepEqual(await applyVendorSchema(f.options, receipt), {stagingOnly: true, objects: 8, rows: 0});
  assert.equal(f.writes(), 1);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM memberships").get().n, 1);
  await assert.rejects(() => applyVendorSchema(f.options, receipt), /already exists/);
  assert.equal(f.writes(), 1);
});

test("invalid receipt, changed catalog, stale main and wrong database prevent a write", async t => {
  const f = fixture(t);
  const receipt = await prepareVendorSchema(f.options);
  for (const change of [{database:"wrong"}, {sourceSha:"b".repeat(40)}, {runId:"2"}, {bookmark:""}]) {
    await assert.rejects(() => applyVendorSchema(f.options, {...receipt, ...change}));
  }
  await assert.rejects(() => applyVendorSchema({...f.options, verifyMain:async()=>{throw Error("main changed");}},receipt), /main changed/);
  f.identity.uuid = "8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce";
  await assert.rejects(() => applyVendorSchema(f.options, receipt));
  f.identity.uuid = DATABASE;
  f.db.exec("CREATE TABLE unrelated_change(value TEXT)");
  await assert.rejects(() => applyVendorSchema(f.options, receipt), /inventory changed/);
  assert.equal(f.writes(), 0);
});

test("workflow requires independent staging approval and a successfully uploaded receipt before applying", () => {
  const workflow = readFileSync(new URL("../.github/workflows/vendor-pop-staging-schema.yml", import.meta.url), "utf8");
  const protectedJob = workflow.slice(workflow.indexOf("  apply:"));
  assert.match(protectedJob, /environment: general-ai-private-staging/);
  assert.match(workflow, /prevent_self_review==true/);
  assert.match(workflow, /can_admins_bypass==false/);
  assert.match(protectedJob, /prepare[\s\S]+id: recovery[\s\S]+if: steps\.recovery\.outcome == 'success'[\s\S]+\.mjs apply/);
  assert.doesNotMatch(workflow, /environment: production|wrangler deploy/);
});
