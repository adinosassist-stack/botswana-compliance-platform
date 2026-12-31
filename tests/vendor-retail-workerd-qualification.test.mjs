import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readVendorDay, recordVendorEvent } from "../server/vendor-retail-store.mjs";

const schema = readFileSync(new URL("../db/drafts/vendor-retail-phase0.sql", import.meta.url), "utf8");

test("Vendor draft schema and checkout rollback on disposable workerd D1", {
  skip: process.env.THEBE_VENDOR_LOCAL_D1_QUALIFICATION !== "1",
  timeout: 45000,
}, async () => {
  const { unstable_splitSqlQuery } = await import("wrangler");
  const { Miniflare, convertV4MiniflareOptions } = await import("miniflare");
  const options = convertV4MiniflareOptions({
    host: "127.0.0.1",
    port: 0,
    modules: true,
    script: 'export default {fetch(){return new Response("offline only")}}',
    compatibilityDate: "2026-09-03",
    d1Databases: { DB: "vendor-local-d1" },
  });
  options.telemetry = { enabled: false };
  const emulator = new Miniflare(options);

  try {
    const db = await emulator.getD1Database("DB");
    const apply = async sql => {
      for (const statement of unstable_splitSqlQuery(sql)) {
        assert.equal((await db.prepare(statement).run()).success, true);
      }
    };
    await apply(`
      CREATE TABLE memberships(tenant_id TEXT,user_id TEXT,role TEXT,status TEXT);
      CREATE TABLE operating_locations(tenant_id TEXT,id TEXT,active INTEGER,name TEXT);
      CREATE TABLE finance_customers(tenant_id TEXT,id TEXT,status TEXT);
      CREATE TABLE finance_invoices(tenant_id TEXT,id TEXT,customer_id TEXT,total_minor INTEGER,currency TEXT,status TEXT);
      CREATE TABLE subscriptions(tenant_id TEXT PRIMARY KEY,plan TEXT,status TEXT,trial_ends_at TEXT,current_period_ends_at TEXT);
      INSERT INTO subscriptions VALUES('tenant','protect','trialing',datetime('now','+14 days'),NULL);
      INSERT INTO memberships VALUES('tenant','owner','owner','active');
      INSERT INTO operating_locations VALUES('tenant','market',1,'Market');
    `);
    const inventory = async () => (await db.prepare(
      "SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name"
    ).all()).results;
    const baseline = await inventory();
    assert.equal(unstable_splitSqlQuery(schema).length, 8);
    await apply(schema);

    const scope = { tenantId: "tenant", locationId: "market", actorId: "owner", role: "owner" };
    const now = new Date("2026-12-27T08:00:00Z");
    let id = 0;
    const event = request => recordVendorEvent({ db, scope, now, request, newId: () => String(++id) });
    await event({
      kind: "product", requestKey: "create-product-00001", sku: "tomato",
      name: "Tomato", unit: "each", unitPriceMinor: 200,
    });
    await event({
      kind: "receive", requestKey: "receive-stock-00001", sku: "tomato",
      quantityMilli: 100000, costMinor: 15000, method: "cash",
    });
    const sale = {
      kind: "sale", requestKey: "sell-tomatoes-00001",
      lines: [{ sku: "tomato", quantityMilli: 5000 }],
      tenders: [{ method: "cash", amountMinor: 1000 }],
    };
    const recorded = await event(sale);
    assert.equal(recorded.recorded, true);
    const replay = await event(sale);
    assert.equal(replay.replayed, true);
    assert.equal(replay.eventId, recorded.eventId);
    await assert.rejects(event({
      ...sale, requestKey: "oversell-stock-00001",
      lines: [{ sku: "tomato", quantityMilli: 100000 }],
      tenders: [{ method: "cash", amountMinor: 20000 }],
    }));
    const day = await readVendorDay({ db, scope, now });
    assert.equal(day.products[0].availableMilli, 95000);
    assert.equal(day.totals.salesMinor, 1000);
    await assert.rejects(readVendorDay({ db, scope: { ...scope, tenantId: "other" }, now }));

    const key = [scope.tenantId, scope.locationId, "tomato"];
    const row = " WHERE tenant_id=? AND location_id=? AND sku=?";
    const stock = () => db.prepare("SELECT available_milli,revision FROM vendor_retail_products" + row)
      .bind(...key).first();
    const before = await stock();
    await db.prepare("UPDATE subscriptions SET status='paused' WHERE tenant_id='tenant'").run();
    await assert.rejects(event({...sale,requestKey:'expired-sale-00001'}),/vendor_subscription_inactive/);
    assert.deepEqual(await stock(),before);
    assert.equal((await event(sale)).replayed,true);
    await db.prepare("UPDATE subscriptions SET status='active',current_period_ends_at=datetime('now','+30 days') WHERE tenant_id='tenant'").run();
    await assert.rejects(db.batch([
      db.prepare("UPDATE vendor_retail_products SET available_milli=0" + row).bind(...key),
      db.prepare("UPDATE vendor_retail_products SET revision=0" + row).bind(...key),
    ]));
    assert.deepEqual(await stock(), before);

    // This reverses the draft schema only in the disposable fixture.
    await apply("DROP TABLE vendor_retail_lines; DROP TABLE vendor_retail_events; DROP TABLE vendor_retail_products;");
    assert.deepEqual(await inventory(), baseline);
    assert.equal((await db.prepare("SELECT count(*) n FROM memberships").first()).n, 1);
    assert.equal((await db.prepare("SELECT count(*) n FROM operating_locations").first()).n, 1);
    assert.equal((await db.prepare("PRAGMA quick_check").first()).quick_check, "ok");
  } finally {
    await emulator.dispose();
  }
});
