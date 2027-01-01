-- Review-only additive Luna settlement schema. Apply AFTER both approved
-- general-ai-shared-budget migrations, only in an atomic D1 batch while AI
-- is disabled and drained. Do not reapply the legacy settlement migration
-- after this migration. Existing balances, reservations and settlements remain.
-- A Luna reservation tag is created atomically with the unchanged $0.10
-- reservation. This prevents settling an old-model request using Luna rates
-- and keeps the existing reservation schema compatible with release rollback.
CREATE TABLE IF NOT EXISTS general_ai_global_luna_reservation (
  request_id TEXT PRIMARY KEY REFERENCES general_ai_global_reservation(request_id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS general_ai_global_luna_settlement (
  request_id TEXT PRIMARY KEY REFERENCES general_ai_global_luna_reservation(request_id),
  model TEXT NOT NULL CHECK(model='gpt-6-luna'),
  input_tokens INTEGER NOT NULL CHECK(typeof(input_tokens)='integer' AND input_tokens BETWEEN 1 AND 128000),
  output_tokens INTEGER NOT NULL CHECK(typeof(output_tokens)='integer' AND output_tokens BETWEEN 1 AND 1200),
  search_calls INTEGER NOT NULL CHECK(search_calls IN (0,1)),
  charged_micro_usd INTEGER NOT NULL CHECK(typeof(charged_micro_usd)='integer'
    AND charged_micro_usd BETWEEN 1 AND 100000
    AND charged_micro_usd=(input_tokens+output_tokens*5+9)/10+search_calls*22800),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER IF NOT EXISTS general_ai_global_luna_reservation_validate
BEFORE INSERT ON general_ai_global_luna_reservation BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM general_ai_global_reservation WHERE request_id=NEW.request_id)
    OR EXISTS (SELECT 1 FROM general_ai_global_settlement WHERE request_id=NEW.request_id)
    THEN RAISE(ABORT,'general_ai_invalid_luna_reservation') END;
END;
CREATE TRIGGER IF NOT EXISTS general_ai_global_luna_reservation_no_update
BEFORE UPDATE ON general_ai_global_luna_reservation
BEGIN SELECT RAISE(ABORT,'general_ai_reservation_immutable'); END;
CREATE TRIGGER IF NOT EXISTS general_ai_global_luna_reservation_no_delete
BEFORE DELETE ON general_ai_global_luna_reservation
BEGIN SELECT RAISE(ABORT,'general_ai_reservation_immutable'); END;
-- Both models use the same original reservation and monthly ledger. Existing
-- legacy settlement rows are immutable; the two tables cannot settle one ID.
CREATE TRIGGER IF NOT EXISTS general_ai_global_legacy_excludes_luna
BEFORE INSERT ON general_ai_global_settlement
WHEN EXISTS (SELECT 1 FROM general_ai_global_luna_reservation WHERE request_id=NEW.request_id)
BEGIN SELECT RAISE(ABORT,'general_ai_already_settled'); END;
CREATE TRIGGER IF NOT EXISTS general_ai_global_luna_validate
BEFORE INSERT ON general_ai_global_luna_settlement BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM general_ai_global_luna_reservation WHERE request_id=NEW.request_id)
    OR EXISTS (SELECT 1 FROM general_ai_global_settlement WHERE request_id=NEW.request_id)
    OR NOT EXISTS (SELECT 1 FROM general_ai_global_reservation r
      WHERE r.request_id=NEW.request_id AND NEW.charged_micro_usd<=r.amount_micro_usd
        AND NEW.search_calls=CASE WHEN r.kind='research' THEN 1 ELSE 0 END)
    THEN RAISE(ABORT,'general_ai_invalid_settlement') END;
END;
DROP TRIGGER IF EXISTS general_ai_global_no_reset;
-- Retain the original trigger name so older runtime rollback remains compatible.
-- The successor readiness probe also verifies the trigger references Luna.
CREATE TRIGGER general_ai_global_no_reset
BEFORE UPDATE ON general_ai_global_monthly_budget
WHEN NEW.period<>OLD.period OR NEW.limit_micro_usd<>OLD.limit_micro_usd
 OR NEW.reserved_micro_usd<>(SELECT COALESCE(SUM(COALESCE(s.charged_micro_usd,l.charged_micro_usd,r.amount_micro_usd)),0)
   FROM general_ai_global_reservation r LEFT JOIN general_ai_global_settlement s
   ON s.request_id=r.request_id LEFT JOIN general_ai_global_luna_settlement l
   ON l.request_id=r.request_id WHERE r.period=OLD.period)
BEGIN SELECT RAISE(ABORT,'general_ai_budget_immutable'); END;
CREATE TRIGGER IF NOT EXISTS general_ai_global_luna_settle
AFTER INSERT ON general_ai_global_luna_settlement BEGIN
  UPDATE general_ai_global_monthly_budget
    SET reserved_micro_usd=reserved_micro_usd-(SELECT amount_micro_usd FROM general_ai_global_reservation WHERE request_id=NEW.request_id)+NEW.charged_micro_usd
    WHERE period=(SELECT period FROM general_ai_global_reservation WHERE request_id=NEW.request_id);
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'general_ai_settlement_failed') END;
END;
CREATE TRIGGER IF NOT EXISTS general_ai_global_luna_no_update
BEFORE UPDATE ON general_ai_global_luna_settlement
BEGIN SELECT RAISE(ABORT,'general_ai_settlement_immutable'); END;
CREATE TRIGGER IF NOT EXISTS general_ai_global_luna_no_delete
BEFORE DELETE ON general_ai_global_luna_settlement
BEGIN SELECT RAISE(ABORT,'general_ai_settlement_immutable'); END;
