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
