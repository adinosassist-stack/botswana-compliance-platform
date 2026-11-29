-- Apply AFTER general-ai-shared-budget.sql, with both AI switches off, in one
-- atomic D1 batch. Retains all existing reservations, months and limits.
CREATE TABLE IF NOT EXISTS general_ai_global_settlement (
  request_id TEXT PRIMARY KEY REFERENCES general_ai_global_reservation(request_id),
  model TEXT NOT NULL CHECK(model='gpt-4.1-mini-2025-04-14'),
  input_tokens INTEGER NOT NULL CHECK(typeof(input_tokens)='integer' AND input_tokens BETWEEN 1 AND 1047576),
  output_tokens INTEGER NOT NULL CHECK(typeof(output_tokens)='integer' AND output_tokens BETWEEN 1 AND 1200),
  search_calls INTEGER NOT NULL CHECK(search_calls IN (0,1)),
  charged_micro_usd INTEGER NOT NULL CHECK(typeof(charged_micro_usd)='integer'
    AND charged_micro_usd BETWEEN 1 AND 100000
    AND charged_micro_usd=(input_tokens*4+output_tokens*16+9)/10+search_calls*13200),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS general_ai_global_reservation_period
  ON general_ai_global_reservation(period);
-- The inserted row must be visible before validating the new ledger balance.
DROP TRIGGER IF EXISTS general_ai_global_reserve;
CREATE TRIGGER general_ai_global_reserve
BEFORE INSERT ON general_ai_global_reservation BEGIN
  SELECT CASE WHEN NEW.period<>strftime('%Y-%m','now')
    THEN RAISE(ABORT,'general_ai_invalid_period') END;
  INSERT INTO general_ai_global_monthly_budget(period) VALUES (NEW.period)
    ON CONFLICT(period) DO NOTHING;
END;
CREATE TRIGGER IF NOT EXISTS general_ai_global_charge_reservation
AFTER INSERT ON general_ai_global_reservation BEGIN
  UPDATE general_ai_global_monthly_budget
    SET reserved_micro_usd=reserved_micro_usd+NEW.amount_micro_usd
    WHERE period=NEW.period AND reserved_micro_usd<=limit_micro_usd-NEW.amount_micro_usd;
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'general_ai_budget_exhausted') END;
END;
DROP TRIGGER IF EXISTS general_ai_global_no_reset;
CREATE TRIGGER general_ai_global_no_reset
BEFORE UPDATE ON general_ai_global_monthly_budget
WHEN NEW.period<>OLD.period OR NEW.limit_micro_usd<>OLD.limit_micro_usd
 OR NEW.reserved_micro_usd<>(SELECT COALESCE(SUM(COALESCE(s.charged_micro_usd,r.amount_micro_usd)),0)
   FROM general_ai_global_reservation r LEFT JOIN general_ai_global_settlement s
   ON s.request_id=r.request_id WHERE r.period=OLD.period)
BEGIN SELECT RAISE(ABORT,'general_ai_budget_immutable'); END;
CREATE TRIGGER IF NOT EXISTS general_ai_global_settlement_validate
BEFORE INSERT ON general_ai_global_settlement BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM general_ai_global_reservation r
    WHERE r.request_id=NEW.request_id AND NEW.charged_micro_usd<=r.amount_micro_usd
      AND NEW.search_calls=CASE WHEN r.kind='research' THEN 1 ELSE 0 END)
    THEN RAISE(ABORT,'general_ai_invalid_settlement') END;
END;
CREATE TRIGGER IF NOT EXISTS general_ai_global_settle
AFTER INSERT ON general_ai_global_settlement BEGIN
  UPDATE general_ai_global_monthly_budget
    SET reserved_micro_usd=reserved_micro_usd-(SELECT amount_micro_usd FROM general_ai_global_reservation WHERE request_id=NEW.request_id)+NEW.charged_micro_usd
    WHERE period=(SELECT period FROM general_ai_global_reservation WHERE request_id=NEW.request_id);
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'general_ai_settlement_failed') END;
END;
CREATE TRIGGER IF NOT EXISTS general_ai_global_settlement_no_update
BEFORE UPDATE ON general_ai_global_settlement
BEGIN SELECT RAISE(ABORT,'general_ai_settlement_immutable'); END;
CREATE TRIGGER IF NOT EXISTS general_ai_global_settlement_no_delete
BEFORE DELETE ON general_ai_global_settlement
BEGIN SELECT RAISE(ABORT,'general_ai_settlement_immutable'); END;
