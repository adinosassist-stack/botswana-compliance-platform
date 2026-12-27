-- PRIVATE SYNTHETIC PROPOSAL ONLY; no remote schema application.
-- Metadata only, no address, body, attachment, or historical import.
CREATE TABLE kiki_whatsapp_inbound (
 tenant_id TEXT NOT NULL, owner_id TEXT NOT NULL, connection_id TEXT NOT NULL,
 connection_revision INTEGER NOT NULL, provider_account_id TEXT NOT NULL,
 provider_message_id TEXT NOT NULL, contact_id TEXT NOT NULL, customer_id TEXT NOT NULL,
 received_at INTEGER NOT NULL, recorded_at INTEGER NOT NULL, media_kind TEXT NOT NULL,
 PRIMARY KEY(tenant_id,provider_account_id,provider_message_id),
 FOREIGN KEY(tenant_id,connection_id) REFERENCES kiki_pilot_connection_state(tenant_id,id)
);
CREATE INDEX kiki_inbound_contact ON kiki_whatsapp_inbound(tenant_id,owner_id,contact_id,received_at);
CREATE TRIGGER kiki_inbound_immutable BEFORE UPDATE ON kiki_whatsapp_inbound
BEGIN SELECT RAISE(ABORT,'inbound_immutable'); END;
