-- Additive migration. Production application requires separate reviewed approval.
-- One global US$10 UTC-calendar-month budget; no tenant/founder bypass.
CREATE TABLE IF NOT EXISTS general_ai_global_monthly_budget (
  period TEXT PRIMARY KEY CHECK(period GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  limit_micro_usd INTEGER NOT NULL DEFAULT 10000000 CHECK(limit_micro_usd=10000000),
  reserved_micro_usd INTEGER NOT NULL DEFAULT 0
    CHECK(typeof(reserved_micro_usd)='integer' AND reserved_micro_usd BETWEEN 0 AND limit_micro_usd)
);
CREATE TABLE IF NOT EXISTS general_ai_global_reservation (
  request_id TEXT PRIMARY KEY,
  period TEXT NOT NULL REFERENCES general_ai_global_monthly_budget(period),
  amount_micro_usd INTEGER NOT NULL CHECK(amount_micro_usd=100000),
  kind TEXT NOT NULL CHECK(kind IN ('chat','research')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER IF NOT EXISTS general_ai_global_reserve
BEFORE INSERT ON general_ai_global_reservation BEGIN
  SELECT CASE WHEN NEW.period<>strftime('%Y-%m','now')
    THEN RAISE(ABORT,'general_ai_invalid_period') END;
  INSERT INTO general_ai_global_monthly_budget(period) VALUES (NEW.period)
    ON CONFLICT(period) DO NOTHING;
  UPDATE general_ai_global_monthly_budget
    SET reserved_micro_usd=reserved_micro_usd+NEW.amount_micro_usd
    WHERE period=NEW.period AND reserved_micro_usd<=limit_micro_usd-NEW.amount_micro_usd;
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'general_ai_budget_exhausted') END;
END;
CREATE TRIGGER IF NOT EXISTS general_ai_global_no_reset
BEFORE UPDATE ON general_ai_global_monthly_budget
WHEN NEW.period<>OLD.period OR NEW.limit_micro_usd<>OLD.limit_micro_usd
  OR NEW.reserved_micro_usd<OLD.reserved_micro_usd
BEGIN SELECT RAISE(ABORT,'general_ai_budget_immutable'); END;
CREATE TRIGGER IF NOT EXISTS general_ai_global_no_delete
BEFORE DELETE ON general_ai_global_monthly_budget
BEGIN SELECT RAISE(ABORT,'general_ai_budget_immutable'); END;
CREATE TRIGGER IF NOT EXISTS general_ai_global_reservation_no_update
BEFORE UPDATE ON general_ai_global_reservation
BEGIN SELECT RAISE(ABORT,'general_ai_reservation_immutable'); END;
CREATE TRIGGER IF NOT EXISTS general_ai_global_reservation_no_delete
BEFORE DELETE ON general_ai_global_reservation
BEGIN SELECT RAISE(ABORT,'general_ai_reservation_immutable'); END;
