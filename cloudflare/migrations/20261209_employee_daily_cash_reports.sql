-- Additive, review-only until separately approved migration and feature activation.
-- Reuses Employee self-service identity and employee cash advances. No Finance ledger writes.
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS employee_daily_cash_reports(
 id TEXT PRIMARY KEY,
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
 location_id TEXT REFERENCES operating_locations(id),
 report_date TEXT NOT NULL CHECK(length(report_date)=10),
 revision INTEGER NOT NULL CHECK(revision>=1),
 status TEXT NOT NULL CHECK(status IN ('submitted','returned','approved')),
 payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
 totals_json TEXT NOT NULL CHECK(json_valid(totals_json)),
 warnings_json TEXT NOT NULL CHECK(json_valid(warnings_json)),
 opening_minor INTEGER NOT NULL,
 expected_minor INTEGER NOT NULL,
 counted_minor INTEGER NOT NULL CHECK(counted_minor BETWEEN 0 AND 100000000),
 opening_provisional INTEGER NOT NULL CHECK(opening_provisional IN (0,1)),
 review_note TEXT NOT NULL DEFAULT '' CHECK(length(review_note)<=500),
 last_event_id TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(tenant_id,employee_id,report_date)
);
CREATE INDEX IF NOT EXISTS employee_daily_cash_queue_idx ON employee_daily_cash_reports(tenant_id,report_date,employee_id);
CREATE TABLE IF NOT EXISTS employee_daily_cash_history(
 id TEXT PRIMARY KEY,
 report_id TEXT NOT NULL REFERENCES employee_daily_cash_reports(id) ON DELETE CASCADE,
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL CHECK(revision>=1),
 action TEXT NOT NULL CHECK(action IN ('submit','correct','approve','return')),
 actor_kind TEXT NOT NULL CHECK(actor_kind IN ('employee','owner')),
 actor_id TEXT NOT NULL,
 request_key TEXT,
 request_json TEXT,
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(report_id,revision),
 UNIQUE(tenant_id,employee_id,request_key)
);
CREATE TRIGGER IF NOT EXISTS employee_daily_cash_report_tenant_insert
BEFORE INSERT ON employee_daily_cash_reports
WHEN NOT EXISTS(SELECT 1 FROM employees e WHERE e.id=NEW.employee_id AND e.tenant_id=NEW.tenant_id)
 OR (NEW.location_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM operating_locations l WHERE l.id=NEW.location_id AND l.tenant_id=NEW.tenant_id))
BEGIN SELECT RAISE(ABORT,'daily_cash_tenant_mismatch'); END;
CREATE TRIGGER IF NOT EXISTS employee_daily_cash_report_tenant_update
BEFORE UPDATE ON employee_daily_cash_reports
WHEN NEW.tenant_id!=OLD.tenant_id OR NEW.employee_id!=OLD.employee_id OR NEW.report_date!=OLD.report_date
 OR (NEW.location_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM operating_locations l WHERE l.id=NEW.location_id AND l.tenant_id=NEW.tenant_id))
BEGIN SELECT RAISE(ABORT,'daily_cash_tenant_mismatch'); END;
CREATE TRIGGER IF NOT EXISTS employee_daily_cash_history_tenant_guard
BEFORE INSERT ON employee_daily_cash_history
WHEN NOT EXISTS(SELECT 1 FROM employee_daily_cash_reports r WHERE r.id=NEW.report_id AND r.tenant_id=NEW.tenant_id AND r.employee_id=NEW.employee_id AND r.revision=NEW.revision AND r.last_event_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'daily_cash_history_mismatch'); END;

-- A tenant revision prevents approving reconciliation from a mixed/stale read.
CREATE TABLE IF NOT EXISTS employee_daily_cash_state(
 tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
 version INTEGER NOT NULL DEFAULT 0
);
CREATE TRIGGER IF NOT EXISTS daily_cash_state_employee_daily_cash_reports_insert
AFTER INSERT ON employee_daily_cash_reports
BEGIN
 INSERT INTO employee_daily_cash_state(tenant_id,version) SELECT id,1 FROM tenants WHERE id=NEW.tenant_id
 ON CONFLICT(tenant_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS daily_cash_state_employee_daily_cash_reports_update
AFTER UPDATE ON employee_daily_cash_reports
BEGIN
 INSERT INTO employee_daily_cash_state(tenant_id,version) SELECT id,1 FROM tenants WHERE id=NEW.tenant_id
 ON CONFLICT(tenant_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS daily_cash_state_employee_daily_cash_reports_delete
AFTER DELETE ON employee_daily_cash_reports
BEGIN
 INSERT INTO employee_daily_cash_state(tenant_id,version) SELECT id,1 FROM tenants WHERE id=OLD.tenant_id
 ON CONFLICT(tenant_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS daily_cash_state_employee_cash_entries_insert
AFTER INSERT ON employee_cash_entries
BEGIN
 INSERT INTO employee_daily_cash_state(tenant_id,version) SELECT id,1 FROM tenants WHERE id=NEW.tenant_id
 ON CONFLICT(tenant_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS daily_cash_state_employee_cash_entries_update
AFTER UPDATE ON employee_cash_entries
BEGIN
 INSERT INTO employee_daily_cash_state(tenant_id,version) SELECT id,1 FROM tenants WHERE id=NEW.tenant_id
 ON CONFLICT(tenant_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS daily_cash_state_employee_cash_entries_delete
AFTER DELETE ON employee_cash_entries
BEGIN
 INSERT INTO employee_daily_cash_state(tenant_id,version) SELECT id,1 FROM tenants WHERE id=OLD.tenant_id
 ON CONFLICT(tenant_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS daily_cash_state_employee_cash_counts_insert
AFTER INSERT ON employee_cash_counts
BEGIN
 INSERT INTO employee_daily_cash_state(tenant_id,version) SELECT id,1 FROM tenants WHERE id=NEW.tenant_id
 ON CONFLICT(tenant_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS daily_cash_state_employee_cash_counts_update
AFTER UPDATE ON employee_cash_counts
BEGIN
 INSERT INTO employee_daily_cash_state(tenant_id,version) SELECT id,1 FROM tenants WHERE id=NEW.tenant_id
 ON CONFLICT(tenant_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS daily_cash_state_employee_cash_counts_delete
AFTER DELETE ON employee_cash_counts
BEGIN
 INSERT INTO employee_daily_cash_state(tenant_id,version) SELECT id,1 FROM tenants WHERE id=OLD.tenant_id
 ON CONFLICT(tenant_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS daily_cash_state_employee_reporting_access_insert
AFTER INSERT ON employee_reporting_access
BEGIN
 INSERT INTO employee_daily_cash_state(tenant_id,version) SELECT id,1 FROM tenants WHERE id=NEW.tenant_id
 ON CONFLICT(tenant_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS daily_cash_state_employee_reporting_access_update
AFTER UPDATE ON employee_reporting_access
BEGIN
 INSERT INTO employee_daily_cash_state(tenant_id,version) SELECT id,1 FROM tenants WHERE id=NEW.tenant_id
 ON CONFLICT(tenant_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS daily_cash_state_employee_reporting_access_delete
AFTER DELETE ON employee_reporting_access
BEGIN
 INSERT INTO employee_daily_cash_state(tenant_id,version) SELECT id,1 FROM tenants WHERE id=OLD.tenant_id
 ON CONFLICT(tenant_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS daily_cash_state_employees_insert
AFTER INSERT ON employees
BEGIN
 INSERT INTO employee_daily_cash_state(tenant_id,version) SELECT id,1 FROM tenants WHERE id=NEW.tenant_id
 ON CONFLICT(tenant_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS daily_cash_state_employees_update
AFTER UPDATE ON employees
BEGIN
 INSERT INTO employee_daily_cash_state(tenant_id,version) SELECT id,1 FROM tenants WHERE id=NEW.tenant_id
 ON CONFLICT(tenant_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS daily_cash_state_employees_delete
AFTER DELETE ON employees
BEGIN
 INSERT INTO employee_daily_cash_state(tenant_id,version) SELECT id,1 FROM tenants WHERE id=OLD.tenant_id
 ON CONFLICT(tenant_id) DO UPDATE SET version=version+1;
END;

-- Owner records reimbursement already paid outside Thebe Desk; no funds are transferred.
CREATE TABLE IF NOT EXISTS employee_daily_reimbursements(
 id TEXT PRIMARY KEY,
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
 report_id TEXT NOT NULL REFERENCES employee_daily_cash_reports(id) ON DELETE CASCADE,
 expense_id TEXT NOT NULL,
 amount_minor INTEGER NOT NULL CHECK(amount_minor BETWEEN 1 AND 10000000),
 payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','bank','mobile')),
 payment_reference TEXT NOT NULL CHECK(length(payment_reference) BETWEEN 3 AND 160),
 paid_on TEXT NOT NULL CHECK(length(paid_on)=10),
 recorded_by TEXT NOT NULL REFERENCES users(id),
 request_key TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(tenant_id,report_id,expense_id),
 UNIQUE(tenant_id,request_key)
);
CREATE TRIGGER IF NOT EXISTS employee_daily_reimbursement_tenant_guard
BEFORE INSERT ON employee_daily_reimbursements
WHEN NOT EXISTS(SELECT 1 FROM employee_daily_cash_reports r WHERE r.id=NEW.report_id AND r.tenant_id=NEW.tenant_id AND r.employee_id=NEW.employee_id AND r.status='approved')
BEGIN SELECT RAISE(ABORT,'daily_reimbursement_report_mismatch'); END;

-- Race-safe guard against a late legacy cash entry changing an approved period.
CREATE TRIGGER IF NOT EXISTS employee_daily_cash_legacy_period_lock
BEFORE INSERT ON employee_cash_entries
WHEN EXISTS(SELECT 1 FROM employee_daily_cash_reports r WHERE r.tenant_id=NEW.tenant_id AND r.employee_id=NEW.employee_id AND r.status='approved' AND r.report_date>=NEW.occurred_on)
 AND NOT EXISTS(SELECT 1 FROM employee_cash_entries c WHERE c.tenant_id=NEW.tenant_id AND c.employee_id=NEW.employee_id AND c.idempotency_key=NEW.idempotency_key)
BEGIN SELECT RAISE(ABORT,'approved_cash_period_locked'); END;
