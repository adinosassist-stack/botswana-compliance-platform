-- PRIVATE SYNTHETIC PROPOSAL ONLY. Not a migration; no remote schema application.
-- Immutable delivery observations; never alter the irreversible send claim.
CREATE TABLE kiki_whatsapp_receipts (
 tenant_id TEXT NOT NULL, owner_id TEXT NOT NULL, claim_id TEXT NOT NULL REFERENCES kiki_reply_send_claims(id),
 provider_account_id TEXT NOT NULL, provider_message_id TEXT NOT NULL,
 event_key TEXT NOT NULL CHECK(length(event_key)=64),
 status TEXT NOT NULL CHECK(status IN ('sent','delivered','read','failed')),
 event_at INTEGER NOT NULL, recorded_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,event_key),
 UNIQUE(tenant_id,claim_id,status,event_at)
);
CREATE INDEX kiki_whatsapp_receipts_claim ON kiki_whatsapp_receipts(tenant_id,claim_id,event_at);
CREATE TRIGGER kiki_whatsapp_receipt_immutable BEFORE UPDATE ON kiki_whatsapp_receipts
BEGIN SELECT RAISE(ABORT,'receipt_immutable'); END;
-- Erasure/retention and cleanup must be independently reviewed before mounting.
