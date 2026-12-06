-- Candidate additive PAYE confirmation migration (#2766).
-- Requires independent review, retention/deletion qualification, backup and protected staging authorization.
-- No scheduler activation or rule publication.

CREATE TABLE IF NOT EXISTS paye_payment_month_confirmations (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  payment_month TEXT NOT NULL CHECK(length(payment_month)=7 AND payment_month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]' AND substr(payment_month,6,2) BETWEEN '01' AND '12' AND payment_month BETWEEN '2026-07' AND '9998-12'),
  confirmed_by TEXT NOT NULL REFERENCES users(id),
  confirmed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(tenant_id,payment_month)
);
