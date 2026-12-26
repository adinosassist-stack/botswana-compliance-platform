-- PROPOSAL FOR SYNTHETIC TESTS ONLY. Not a production migration.
-- Explicitly requires independent review before any remote schema application.
-- No provider credentials, message body, recipient address or PDF bytes here.
-- Depends on existing customer_contacts and finance_customers consent records.
CREATE TABLE kiki_pilot_connection_state (
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, owner_id TEXT NOT NULL,
 channel TEXT NOT NULL CHECK(channel IN ('gmail','whatsapp')),
 provider_account_id TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),
 isolated_test_account INTEGER NOT NULL CHECK(isolated_test_account=1),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), expires_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,id), UNIQUE(channel,provider_account_id)
);
CREATE TRIGGER kiki_connection_revision_guard BEFORE UPDATE ON kiki_pilot_connection_state
WHEN NEW.tenant_id<>OLD.tenant_id OR NEW.id<>OLD.id OR NEW.owner_id<>OLD.owner_id OR NEW.channel<>OLD.channel OR NEW.provider_account_id<>OLD.provider_account_id OR NEW.revision<=OLD.revision
BEGIN SELECT RAISE(ABORT,'kiki_connection_revision_invalid'); END;

-- The reviewed host must create an approval only after an explicit owner UI
-- action and rechecking the exact current quote/reply selection. Rows never
-- grant a provider call themselves.
CREATE TABLE kiki_reply_authorizations (
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, owner_id TEXT NOT NULL, selection_id TEXT NOT NULL,
 connection_id TEXT NOT NULL, connection_revision INTEGER NOT NULL CHECK(connection_revision>0),
 channel TEXT NOT NULL CHECK(channel IN ('gmail','whatsapp')),
 contact_id TEXT NOT NULL, customer_id TEXT NOT NULL, contact_hash TEXT NOT NULL,
 thread_id TEXT NOT NULL, inbound_message_id TEXT NOT NULL,
 review_digest TEXT NOT NULL CHECK(length(review_digest)=64),
 approved_at INTEGER NOT NULL, expires_at INTEGER NOT NULL CHECK(expires_at>approved_at AND expires_at-approved_at<=900000),
 status TEXT NOT NULL CHECK(status IN ('approved','revoked')),
 PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,connection_id) REFERENCES kiki_pilot_connection_state(tenant_id,id)
);
-- No generic edit/reapproval of an existing row: create a new approval for a new review.
CREATE TRIGGER kiki_reply_authorization_immutable BEFORE UPDATE ON kiki_reply_authorizations
WHEN NEW.tenant_id<>OLD.tenant_id OR NEW.id<>OLD.id OR NEW.owner_id<>OLD.owner_id OR NEW.selection_id<>OLD.selection_id OR
 NEW.connection_id<>OLD.connection_id OR NEW.connection_revision<>OLD.connection_revision OR NEW.channel<>OLD.channel OR
 NEW.contact_id<>OLD.contact_id OR NEW.customer_id<>OLD.customer_id OR NEW.contact_hash<>OLD.contact_hash OR
 NEW.thread_id<>OLD.thread_id OR NEW.inbound_message_id<>OLD.inbound_message_id OR NEW.review_digest<>OLD.review_digest OR
 NEW.approved_at<>OLD.approved_at OR NEW.expires_at<>OLD.expires_at OR
 NOT (NEW.status=OLD.status OR (OLD.status='approved' AND NEW.status='revoked'))
BEGIN SELECT RAISE(ABORT,'kiki_reply_authorization_immutable'); END;

-- Revocation stays revoked even if a contact reconsents later, including within
-- the same timestamp tick. A fresh explicit owner approval is required.
CREATE TRIGGER kiki_reply_contact_revocation AFTER UPDATE OF consent_status,status,consent_recorded_at ON customer_contacts
WHEN NEW.consent_status IS NOT OLD.consent_status OR NEW.status IS NOT OLD.status OR NEW.consent_recorded_at IS NOT OLD.consent_recorded_at
BEGIN
 UPDATE kiki_reply_authorizations SET status='revoked'
 WHERE tenant_id=NEW.tenant_id AND contact_id=NEW.id AND status='approved';
END;
CREATE TRIGGER kiki_reply_customer_revocation AFTER UPDATE OF status ON finance_customers
WHEN NEW.status IS NOT OLD.status
BEGIN
 UPDATE kiki_reply_authorizations SET status='revoked'
 WHERE tenant_id=NEW.tenant_id AND customer_id=NEW.id AND status='approved';
END;

CREATE TABLE kiki_reply_send_claims (
 id TEXT NOT NULL PRIMARY KEY, tenant_id TEXT NOT NULL, owner_id TEXT NOT NULL, authorization_id TEXT NOT NULL,
 channel TEXT NOT NULL CHECK(channel IN ('gmail','whatsapp')), connection_id TEXT NOT NULL, provider_account_id TEXT NOT NULL,
 thread_id TEXT NOT NULL, inbound_message_id TEXT NOT NULL, review_digest TEXT NOT NULL CHECK(length(review_digest)=64),
 claimed_at INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('claimed','dispatch_started','provider_accepted','definitive_rejected','unknown')),
 dispatch_started_at INTEGER, provider_message_id TEXT, outcome_at INTEGER,
 UNIQUE(tenant_id,authorization_id),
 UNIQUE(tenant_id,channel,provider_account_id,inbound_message_id),
 FOREIGN KEY(tenant_id,authorization_id) REFERENCES kiki_reply_authorizations(tenant_id,id),
 CHECK((state='claimed' AND dispatch_started_at IS NULL AND provider_message_id IS NULL AND outcome_at IS NULL) OR
       (state='dispatch_started' AND dispatch_started_at IS NOT NULL AND dispatch_started_at>=claimed_at AND provider_message_id IS NULL AND outcome_at IS NULL) OR
       (state='provider_accepted' AND dispatch_started_at IS NOT NULL AND dispatch_started_at>=claimed_at AND provider_message_id IS NOT NULL AND outcome_at IS NOT NULL AND outcome_at>=dispatch_started_at) OR
       (state IN ('definitive_rejected','unknown') AND dispatch_started_at IS NOT NULL AND dispatch_started_at>=claimed_at AND provider_message_id IS NULL AND outcome_at IS NOT NULL AND outcome_at>=dispatch_started_at))
);
CREATE TRIGGER kiki_reply_claim_irreversible BEFORE UPDATE ON kiki_reply_send_claims
WHEN NEW.id<>OLD.id OR NEW.tenant_id<>OLD.tenant_id OR NEW.owner_id<>OLD.owner_id OR NEW.authorization_id<>OLD.authorization_id OR
 NEW.channel<>OLD.channel OR NEW.connection_id<>OLD.connection_id OR NEW.provider_account_id<>OLD.provider_account_id OR NEW.thread_id<>OLD.thread_id OR
 NEW.inbound_message_id<>OLD.inbound_message_id OR NEW.review_digest<>OLD.review_digest OR NEW.claimed_at<>OLD.claimed_at OR
 NOT ((OLD.state='claimed' AND NEW.state='dispatch_started' AND NEW.dispatch_started_at IS NOT NULL) OR
 (OLD.state='dispatch_started' AND NEW.state IN ('provider_accepted','definitive_rejected','unknown') AND NEW.dispatch_started_at=OLD.dispatch_started_at))
BEGIN SELECT RAISE(ABORT,'kiki_reply_claim_irreversible'); END;
-- Claims remain deduplication tombstones. Retention/tenant erasure policy is a
-- separate reviewed design requirement, not a runtime DELETE route.
CREATE TRIGGER kiki_reply_claim_no_runtime_delete BEFORE DELETE ON kiki_reply_send_claims
BEGIN SELECT RAISE(ABORT,'kiki_reply_claim_delete_not_authorized'); END;
