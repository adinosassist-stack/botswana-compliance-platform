-- Production-compatible REVIEW DRAFT only; do not apply remotely.
-- Requires exact production-compatible D1, owner authorization, independent review,
-- recovery rehearsal, and lifecycle/stock qualification. Preserve the POP staging draft unchanged.
-- The only retail stock balance is this projection of immutable event lines.
CREATE TABLE vendor_retail_products (
 tenant_id TEXT NOT NULL, location_id TEXT NOT NULL, sku TEXT NOT NULL,
 name TEXT NOT NULL, unit TEXT NOT NULL CHECK(unit IN ('each','pack','kg','litre','metre')),
 unit_price_minor INTEGER NOT NULL CHECK(unit_price_minor BETWEEN 1 AND 100000000),
 available_milli INTEGER NOT NULL DEFAULT 0 CHECK(available_milli BETWEEN 0 AND 1000000000),
 carrying_cost_minor INTEGER CHECK(carrying_cost_minor BETWEEN 0 AND 9007199254740991),
 reorder_milli INTEGER NOT NULL DEFAULT 0 CHECK(reorder_milli BETWEEN 0 AND 1000000000),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
 PRIMARY KEY(tenant_id,location_id,sku),
 FOREIGN KEY(tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
);
CREATE TABLE vendor_retail_events (
 tenant_id TEXT NOT NULL, location_id TEXT NOT NULL, request_key TEXT NOT NULL,
 event_id TEXT NOT NULL, actor_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('product','receive','sale','spoilage','expense','return','price','cash_close','adjustment')),
 business_date TEXT NOT NULL, invoice_id TEXT, reversal_of TEXT, request_json TEXT NOT NULL CHECK(json_valid(request_json)),
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
 PRIMARY KEY(tenant_id,request_key), UNIQUE(tenant_id,event_id), UNIQUE(tenant_id,invoice_id), UNIQUE(tenant_id,reversal_of),
 FOREIGN KEY(tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
);
CREATE INDEX vendor_retail_day_idx ON vendor_retail_events(tenant_id,location_id,business_date);
CREATE TABLE vendor_retail_lines (
 tenant_id TEXT NOT NULL, location_id TEXT NOT NULL, request_key TEXT NOT NULL, sku TEXT NOT NULL,
 expected_revision INTEGER NOT NULL CHECK(expected_revision>0),
 quantity_after_milli INTEGER NOT NULL CHECK(quantity_after_milli BETWEEN 0 AND 1000000000),
 carrying_cost_after_minor INTEGER CHECK(carrying_cost_after_minor BETWEEN 0 AND 9007199254740991),
 PRIMARY KEY(tenant_id,request_key,sku),
 FOREIGN KEY(tenant_id,request_key) REFERENCES vendor_retail_events(tenant_id,request_key),
 FOREIGN KEY(tenant_id,location_id,sku) REFERENCES vendor_retail_products(tenant_id,location_id,sku),
 FOREIGN KEY(tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
);
CREATE TRIGGER vendor_retail_event_scope BEFORE INSERT ON vendor_retail_events
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM operating_locations WHERE tenant_id=NEW.tenant_id AND id=NEW.location_id AND active=1)
 OR NOT EXISTS(SELECT 1 FROM memberships WHERE tenant_id=NEW.tenant_id AND user_id=NEW.actor_id AND status='active' AND role='owner')
 THEN RAISE(ABORT,'vendor_scope_changed') END;
 SELECT CASE WHEN NEW.invoice_id IS NOT NULL AND (NEW.kind<>'sale' OR NOT EXISTS(
 SELECT 1 FROM finance_invoices i JOIN finance_customers c ON c.tenant_id=i.tenant_id AND c.id=i.customer_id
 WHERE i.tenant_id=NEW.tenant_id AND i.id=NEW.invoice_id AND i.status='issued' AND i.currency='BWP'
 AND c.status='active' AND i.customer_id=json_extract(NEW.snapshot_json,'$.customerId')
 AND i.total_minor=json_extract(NEW.snapshot_json,'$.totals.creditMinor')))
 THEN RAISE(ABORT,'vendor_invoice_changed') END;
 SELECT CASE WHEN NEW.kind='return' AND NOT EXISTS(
 SELECT 1 FROM vendor_retail_events e WHERE e.tenant_id=NEW.tenant_id AND e.location_id=NEW.location_id
 AND e.event_id=NEW.reversal_of AND e.kind='sale'
 AND json_extract(e.snapshot_json,'$.totals.cashRecordedMinor')=json_extract(e.snapshot_json,'$.totals.revenueMinor')
 AND json_extract(e.snapshot_json,'$.totals.creditMinor')=0 AND json_extract(e.snapshot_json,'$.totals.externalPendingMinor')=0)
 THEN RAISE(ABORT,'vendor_return_changed') END;
 SELECT CASE WHEN NEW.kind='price' AND NOT EXISTS(SELECT 1 FROM vendor_retail_products p WHERE
 p.tenant_id=NEW.tenant_id AND p.location_id=NEW.location_id AND p.sku=json_extract(NEW.snapshot_json,'$.sku')
 AND p.revision=json_extract(NEW.snapshot_json,'$.expectedRevision'))
 THEN RAISE(ABORT,'vendor_stock_conflict') END;
 SELECT CASE WHEN NEW.kind='cash_close' AND (SELECT COUNT(*) FROM vendor_retail_events e WHERE
 e.tenant_id=NEW.tenant_id AND e.location_id=NEW.location_id AND e.business_date=NEW.business_date)<>json_extract(NEW.snapshot_json,'$.observedEvents')
 THEN RAISE(ABORT,'vendor_cash_changed') END;
END;
CREATE TRIGGER vendor_retail_line_guard BEFORE INSERT ON vendor_retail_lines
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM vendor_retail_events e JOIN vendor_retail_products p ON
 p.tenant_id=e.tenant_id AND p.location_id=e.location_id AND p.sku=NEW.sku
 WHERE e.tenant_id=NEW.tenant_id AND e.location_id=NEW.location_id AND e.request_key=NEW.request_key
 AND e.kind IN ('receive','sale','spoilage','return','adjustment') AND p.revision=NEW.expected_revision
 AND ((e.kind IN ('receive','return','adjustment') AND NEW.quantity_after_milli>p.available_milli)
 OR (e.kind IN ('sale','spoilage') AND NEW.quantity_after_milli<p.available_milli)))
 THEN RAISE(ABORT,'vendor_stock_conflict') END;
END;
CREATE TRIGGER vendor_retail_line_projection AFTER INSERT ON vendor_retail_lines
BEGIN
 UPDATE vendor_retail_products SET available_milli=NEW.quantity_after_milli,
 carrying_cost_minor=NEW.carrying_cost_after_minor,revision=revision+1
 WHERE tenant_id=NEW.tenant_id AND location_id=NEW.location_id AND sku=NEW.sku;
END;

CREATE TRIGGER vendor_retail_price_projection AFTER INSERT ON vendor_retail_events
WHEN NEW.kind='price'
BEGIN
 UPDATE vendor_retail_products SET unit_price_minor=json_extract(NEW.snapshot_json,'$.unitPriceMinor'),
 reorder_milli=json_extract(NEW.snapshot_json,'$.reorderMilli'),revision=revision+1
 WHERE tenant_id=NEW.tenant_id AND location_id=NEW.location_id AND sku=json_extract(NEW.snapshot_json,'$.sku');
END;
