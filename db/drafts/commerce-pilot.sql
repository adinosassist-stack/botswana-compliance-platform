-- REVIEW ONLY: SQLite/D1 candidate; not an active migration.
-- Tenant and customer identifiers must be bound to verified server-side identity.
CREATE TABLE commerce_products (
 tenant_id TEXT NOT NULL, sku TEXT NOT NULL, name TEXT NOT NULL,
 price_minor INTEGER NOT NULL CHECK(price_minor > 0),
 variable_cost_minor INTEGER NOT NULL CHECK(variable_cost_minor >= 0),
 active INTEGER NOT NULL DEFAULT 0 CHECK(active IN (0,1)),
 PRIMARY KEY(tenant_id,sku)
);
CREATE TABLE commerce_collection_points (
 tenant_id TEXT NOT NULL, point_id TEXT NOT NULL, name TEXT NOT NULL,
 active INTEGER NOT NULL DEFAULT 0 CHECK(active IN (0,1)),
 PRIMARY KEY(tenant_id,point_id)
);
CREATE TABLE commerce_cycles (
 tenant_id TEXT NOT NULL, cycle_id TEXT NOT NULL,
 opens_at INTEGER NOT NULL, closes_at INTEGER NOT NULL CHECK(closes_at > opens_at),
 PRIMARY KEY(tenant_id,cycle_id)
);
CREATE TABLE commerce_orders (
 tenant_id TEXT NOT NULL, order_id TEXT NOT NULL, customer_id TEXT NOT NULL,
 point_id TEXT NOT NULL, cycle_id TEXT NOT NULL, idempotency_key TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending_payment' CHECK(status IN ('pending_payment','paid','packing','ready','collected','cancelled','refunded')),
 currency TEXT NOT NULL DEFAULT 'BWP' CHECK(currency='BWP'),
 total_minor INTEGER NOT NULL CHECK(total_minor > 0),
 created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,order_id),
 UNIQUE(tenant_id,customer_id,idempotency_key),
 FOREIGN KEY(tenant_id,point_id) REFERENCES commerce_collection_points(tenant_id,point_id),
 FOREIGN KEY(tenant_id,cycle_id) REFERENCES commerce_cycles(tenant_id,cycle_id)
);
CREATE TABLE commerce_order_lines (
 tenant_id TEXT NOT NULL, order_id TEXT NOT NULL, sku TEXT NOT NULL,
 quantity INTEGER NOT NULL CHECK(quantity > 0),
 price_minor INTEGER NOT NULL CHECK(price_minor > 0),
 variable_cost_minor INTEGER NOT NULL CHECK(variable_cost_minor >= 0),
 PRIMARY KEY(tenant_id,order_id,sku),
 FOREIGN KEY(tenant_id,order_id) REFERENCES commerce_orders(tenant_id,order_id),
 FOREIGN KEY(tenant_id,sku) REFERENCES commerce_products(tenant_id,sku)
);
CREATE INDEX commerce_orders_cycle_idx ON commerce_orders(tenant_id,cycle_id,point_id,status);
-- Payment evidence, transactional status transitions, collection credentials,
-- retention, tenant membership and provider integration require separate review.
