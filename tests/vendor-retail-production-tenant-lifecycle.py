#!/usr/bin/env python3
"""Offline SQL contract against canonical checked-in Thebe schema; no remote access."""
from pathlib import Path
import sqlite3
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "db/drafts/vendor-retail-phase0.sql"
CANDIDATE = ROOT / "db/drafts/vendor-retail-production-tenant-lifecycle.sql"
TABLES = ("vendor_retail_lines", "vendor_retail_events", "vendor_retail_products")
CANONICAL = ("tenants", "users", "memberships", "operating_locations", "finance_customers", "finance_invoices")

def definitions():
    text = (ROOT / "cloudflare/schema.sql").read_text() + "\n" + (ROOT / "cloudflare/migrations/049_v108_finance_receivables.sql").read_text()
    for name in CANONICAL:
        match = re.search(rf"CREATE TABLE(?: IF NOT EXISTS)?\s+{name}\s*\([\s\S]*?\);", text, re.I)
        if not match:
            raise AssertionError(f"Missing canonical table: {name}")
        yield match.group(0)

def create_db(draft):
    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys=ON")
    for sql in definitions():
        db.executescript(sql)
    before = db.execute("SELECT type,name,sql FROM sqlite_master").fetchall()
    db.executescript(draft.read_text())
    assert set(before).issubset(set(db.execute("SELECT type,name,sql FROM sqlite_master").fetchall()))
    return db

def seed(db, tenant):
    actor, location = tenant + "-owner", tenant + "-location"
    db.execute("INSERT INTO tenants(id,name) VALUES(?,?)", (tenant, tenant))
    db.execute("INSERT INTO users(id,email) VALUES(?,?)", (actor, actor + "@example.invalid"))
    db.execute("INSERT INTO memberships(tenant_id,user_id,role) VALUES(?,?,'owner')", (tenant, actor))
    db.execute("INSERT INTO operating_locations(id,tenant_id,name) VALUES(?,?,?)", (location, tenant, "Synthetic"))
    db.execute("INSERT INTO vendor_retail_products(tenant_id,location_id,sku,name,unit,unit_price_minor,carrying_cost_minor) VALUES(?,?, 'SKU','Sample','each',1000,0)", (tenant, location))
    db.execute("INSERT INTO vendor_retail_events(tenant_id,location_id,request_key,event_id,actor_id,kind,business_date,request_json,snapshot_json) VALUES(?,?,'receive1','event1',?,'receive','2026-12-31','{}','{}')", (tenant, location, actor))
    db.execute("INSERT INTO vendor_retail_lines VALUES(?,?,'receive1','SKU',1,10000,3000)", (tenant, location))
    db.commit()
    return actor, location

def counts(db, tenant):
    return tuple(db.execute(f"SELECT COUNT(*) FROM {name} WHERE tenant_id=?", (tenant,)).fetchone()[0] for name in TABLES)

def semantics(sql):
    return "\n".join(line for line in sql.splitlines() if not line.startswith("--")).strip()

class VendorProductionLifecycle(unittest.TestCase):
    def test_candidate_only_adds_three_cascades(self):
        draft = semantics(CANDIDATE.read_text())
        clause = ",\n FOREIGN KEY(tenant_id) REFERENCES tenants(id) ON DELETE CASCADE"
        self.assertEqual(draft.count(clause), 3)
        self.assertEqual(draft.replace(clause, ""), semantics(BASE.read_text()))

    def test_original_staging_reproduces_orphans(self):
        with create_db(BASE) as db:
            seed(db, "a")
            db.execute("DELETE FROM tenants WHERE id='a'")
            self.assertEqual(counts(db, "a"), (1, 1, 1))

    def test_candidate_deletes_only_target(self):
        with create_db(CANDIDATE) as db:
            seed(db, "a"); seed(db, "b")
            original = db.execute("SELECT * FROM vendor_retail_products WHERE tenant_id='b'").fetchall()
            self.assertEqual(db.execute("SELECT available_milli,revision FROM vendor_retail_products WHERE tenant_id='a'").fetchone(), (10000, 2))
            db.execute("DELETE FROM tenants WHERE id='a'")
            self.assertEqual(counts(db, "a"), (0, 0, 0))
            self.assertEqual(counts(db, "b"), (1, 1, 1))
            self.assertEqual(db.execute("SELECT * FROM vendor_retail_products WHERE tenant_id='b'").fetchall(), original)
            self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_purge_rollback_retains_target(self):
        with create_db(CANDIDATE) as db:
            seed(db, "a"); seed(db, "b")
            db.execute("BEGIN")
            db.execute("DELETE FROM tenants WHERE id='a'")
            self.assertEqual(counts(db, "a"), (0, 0, 0))
            db.rollback()
            self.assertEqual(counts(db, "a"), (1, 1, 1))
            self.assertEqual(counts(db, "b"), (1, 1, 1))

    def test_owner_and_location_boundary_still_enforced(self):
        with create_db(CANDIDATE) as db:
            actor, loc = seed(db, "a"); _, b_loc = seed(db, "b")
            write = "INSERT INTO vendor_retail_events(tenant_id,location_id,request_key,event_id,actor_id,kind,business_date,request_json,snapshot_json) VALUES('a',?,'reject','e2',?,'expense','2026-12-31','{}','{}')"
            with self.assertRaisesRegex(sqlite3.IntegrityError, "vendor_scope_changed"):
                db.execute(write, (b_loc, actor))
            db.execute("UPDATE memberships SET role='manager' WHERE tenant_id='a' AND user_id=?", (actor,))
            with self.assertRaisesRegex(sqlite3.IntegrityError, "vendor_scope_changed"):
                db.execute(write, (loc, actor))
            self.assertEqual(counts(db, "a"), (1, 1, 1))
            self.assertEqual(counts(db, "b"), (1, 1, 1))

    def test_unknown_tenant_product_rejected(self):
        with create_db(CANDIDATE) as db:
            with self.assertRaisesRegex(sqlite3.IntegrityError, "FOREIGN KEY"):
                db.execute("INSERT INTO vendor_retail_products(tenant_id,location_id,sku,name,unit,unit_price_minor) VALUES('missing','loc','sku','Sample','each',1000)")
            self.assertEqual(counts(db, "missing"), (0,0,0))

if __name__ == "__main__":
    unittest.main()
