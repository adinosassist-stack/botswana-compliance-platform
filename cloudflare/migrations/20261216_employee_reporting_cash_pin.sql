-- Employee reporting PIN: additive, no production activation by this migration alone.
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS employee_report_cash_pins(
 account_id TEXT PRIMARY KEY REFERENCES employee_portal_accounts(id) ON DELETE CASCADE,
 pin_hash TEXT NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- Enrollment/reset invalidates previously issued capabilities and staff sessions.
CREATE TRIGGER IF NOT EXISTS employee_report_cash_pin_insert_revoke
 AFTER INSERT ON employee_report_cash_pins BEGIN
 DELETE FROM employee_portal_sessions WHERE account_id=NEW.account_id;
END;
CREATE TRIGGER IF NOT EXISTS employee_report_cash_pin_update_revoke
 AFTER UPDATE OF pin_hash ON employee_report_cash_pins
 WHEN OLD.pin_hash<>NEW.pin_hash BEGIN
 DELETE FROM employee_portal_sessions WHERE account_id=NEW.account_id;
END;
-- A replacement/revoked staff credential must never leave its old PIN usable.
CREATE TRIGGER IF NOT EXISTS employee_report_cash_pin_account_reset
 AFTER UPDATE OF password_hash,status ON employee_portal_accounts
 WHEN OLD.password_hash<>NEW.password_hash OR OLD.status<>NEW.status BEGIN
 DELETE FROM employee_report_cash_pins WHERE account_id=NEW.id;
 DELETE FROM employee_portal_sessions WHERE account_id=NEW.id;
END;
