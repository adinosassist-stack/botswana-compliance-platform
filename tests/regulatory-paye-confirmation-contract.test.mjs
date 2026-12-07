import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { validatePayePaymentMonth, payeConfirmationKey, PAYE_CONFIRMATION_SCHEMA } from "../cloudflare/src/regulatory-paye-confirmation-contract.js";

test("canonical post-transition months only", () => {
  for (const value of ["2026-06", "2026-13", "2027-1", null, "9999-12"]) assert.equal(validatePayePaymentMonth(value), false);
  assert.equal(validatePayePaymentMonth("2026-07"), true);
  assert.deepEqual(payeConfirmationKey("tenant-a", "2027-01"), ["tenant-a", "2027-01"]);
  assert.throws(() => payeConfirmationKey("", "2027-01"));
});

test("candidate schema enforces tenant/month uniqueness and tenant deletion", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=ON; CREATE TABLE tenants(id TEXT PRIMARY KEY); CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO tenants VALUES ('a'),('b'); INSERT INTO users VALUES ('u');");
    db.exec(PAYE_CONFIRMATION_SCHEMA);
    const insert = db.prepare("INSERT INTO paye_payment_month_confirmations(tenant_id,payment_month,confirmed_by) VALUES (?,?,?)");
    insert.run("a","2027-01","u");
    insert.run("b","2027-01","u");
    assert.throws(() => insert.run("a","2027-01","u"));
    assert.throws(() => insert.run("a","2027-13","u"));
    assert.throws(() => insert.run("missing","2027-01","u"));
    db.exec("DELETE FROM tenants WHERE id='a'");
    assert.equal(db.prepare("SELECT count(*) AS n FROM paye_payment_month_confirmations").get().n,1);
  } finally { db.close(); }
});

import { persistPayeConfirmation } from "../cloudflare/src/regulatory-paye-confirmation-contract.js";

test("guarded persistence rejects unauthorized memberships and preserves first confirmation", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=ON; CREATE TABLE tenants(id TEXT PRIMARY KEY); CREATE TABLE users(id TEXT PRIMARY KEY); CREATE TABLE memberships(tenant_id TEXT,user_id TEXT,role TEXT,status TEXT,PRIMARY KEY(tenant_id,user_id)); INSERT INTO tenants VALUES ('a'),('b'); INSERT INTO users VALUES ('u'),('v'),('r'); INSERT INTO memberships VALUES ('a','u','owner','active'),('a','v','owner','active'),('b','v','owner','active'),('a','r','reviewer','active');");
    db.exec(PAYE_CONFIRMATION_SCHEMA);
    const adapter = {prepare(sql) { return {bind(...args) {return {
      async run() {const result=db.prepare(sql).run(...args); return {success:true,meta:{changes:result.changes}};},
      async first() {return db.prepare(sql).get(...args) ?? null;}
    };}};}};
    const owner={tenantId:"a",userId:"u",role:"owner"};
    const first=await persistPayeConfirmation(adapter,owner,"2026-10");
    assert.equal(first.confirmed_by,"u");
    assert.deepEqual(await persistPayeConfirmation(adapter,{...owner,userId:"v"},"2026-10"),first);
    await assert.rejects(persistPayeConfirmation(adapter,{...owner,tenantId:"b"},"2026-10"),/forbidden/);
    await assert.rejects(persistPayeConfirmation(adapter,{...owner,userId:"r"},"2026-10"),/forbidden/);
    await assert.rejects(persistPayeConfirmation(adapter,{...owner,role:"reviewer"},"2026-10"),/forbidden/);
    await assert.rejects(persistPayeConfirmation(adapter,owner,"2026-07"),/transition_review/);
    db.exec("UPDATE memberships SET status='revoked' WHERE tenant_id='a' AND user_id='u'");
    await assert.rejects(persistPayeConfirmation(adapter,owner,"2026-10"),/forbidden/);
    await assert.rejects(persistPayeConfirmation(adapter,owner,"2026-11"),/forbidden/);
    assert.equal(db.prepare("SELECT count(*) AS n FROM paye_payment_month_confirmations").get().n,1);
  } finally {db.close();}
});
