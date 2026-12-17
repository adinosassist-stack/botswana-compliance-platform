-- REVIEW ONLY: isolated AI export staging D1; do not register or apply automatically.
CREATE TABLE IF NOT EXISTS ai_document_drafts_staging (
 tenant_id TEXT NOT NULL,
 actor_id TEXT NOT NULL,
 conversation_id TEXT NOT NULL,
 message_id TEXT NOT NULL,
 previous_message_id TEXT,
 document_json TEXT NOT NULL CHECK(length(document_json) BETWEEN 2 AND 260000),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at > created_at),
 PRIMARY KEY(tenant_id,actor_id,conversation_id,message_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_document_drafts_staging_expiry
 ON ai_document_drafts_staging(expires_at);
