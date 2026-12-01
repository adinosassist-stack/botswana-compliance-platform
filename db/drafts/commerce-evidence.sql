-- REVIEW ONLY. Apply after commerce-pilot.sql in disposable qualification database.
ALTER TABLE commerce_orders ADD COLUMN request_fingerprint TEXT;
CREATE TABLE commerce_payment_evidence (
 tenant_id TEXT NOT NULL, order_id TEXT NOT NULL,
 provider TEXT NOT NULL, provider_event_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('payment','refund')),
 amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
 currency TEXT NOT NULL CHECK(currency='BWP'),
 verified_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,provider,provider_event_id),
 UNIQUE(tenant_id,order_id,kind),
 FOREIGN KEY(tenant_id,order_id) REFERENCES commerce_orders(tenant_id,order_id)
);
CREATE TABLE commerce_collection_credentials (
 tenant_id TEXT NOT NULL, order_id TEXT NOT NULL,
 digest TEXT NOT NULL CHECK(length(digest)=64),
 expires_at INTEGER NOT NULL, consumed_at INTEGER,
 PRIMARY KEY(tenant_id,order_id),
 FOREIGN KEY(tenant_id,order_id) REFERENCES commerce_orders(tenant_id,order_id)
);
-- Evidence insertion and guarded status update must share an atomic transaction.
-- Provider account ownership, event authenticity and staff authorization are external prerequisites.
-- A retry must compare the stored fingerprint before returning an existing order.
-- Do not enable production until transaction semantics and concurrent replay are tested.
