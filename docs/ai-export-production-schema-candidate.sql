-- REVIEW ONLY. Dedicated production export DB candidate, never core or staging.
-- No migration runner registration, DDL application or provisioning is authorized.
CREATE TABLE IF NOT EXISTS ai_document_drafts (
 tenant_id TEXT NOT NULL,
 actor_id TEXT NOT NULL,
 conversation_id TEXT NOT NULL,
 message_id TEXT NOT NULL,
 previous_message_id TEXT,
 document_json TEXT NOT NULL CHECK(length(document_json) BETWEEN 2 AND 260000),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at > created_at),
 PRIMARY KEY(tenant_id,actor_id,conversation_id,message_id),
 CHECK(previous_message_id IS NULL OR previous_message_id <> message_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_document_drafts_expiry ON ai_document_drafts(expires_at);
CREATE TABLE IF NOT EXISTS ai_document_export_jobs (
 id TEXT PRIMARY KEY NOT NULL,
 tenant_id TEXT NOT NULL,
 actor_id TEXT NOT NULL,
 conversation_id TEXT NOT NULL,
 message_id TEXT NOT NULL,
 content_hash TEXT NOT NULL,
 format TEXT NOT NULL CHECK(format='pdf'),
 document_type TEXT NOT NULL CHECK(document_type IN ('letter','report','research','proposal')),
 status TEXT NOT NULL CHECK(status IN ('queued','completed')),
 object_key TEXT,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at > created_at),
 CHECK((status='queued' AND object_key IS NULL) OR (status='completed' AND object_key IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_ai_export_tenant_actor ON ai_document_export_jobs(tenant_id,actor_id,id);
CREATE INDEX IF NOT EXISTS idx_ai_export_expiry ON ai_document_export_jobs(expires_at);
CREATE TABLE IF NOT EXISTS ai_document_export_quota (
 tenant_id TEXT NOT NULL,
 actor_id TEXT NOT NULL,
 window_start INTEGER NOT NULL,
 used INTEGER NOT NULL CHECK(used > 0),
 PRIMARY KEY(tenant_id,actor_id,window_start)
);
CREATE INDEX IF NOT EXISTS idx_ai_document_export_quota_window ON ai_document_export_quota(window_start);

-- Durable tenant write fence, set only during the existing approved deletion claim.
-- The opaque tenant ID (no document content) remains until a reviewed fence
-- retention/backup policy permits removal. Never remove it merely to retry a purge.
CREATE TABLE IF NOT EXISTS ai_document_erasure_fences (
 tenant_id TEXT PRIMARY KEY NOT NULL,
 fenced_at INTEGER NOT NULL CHECK(fenced_at >= 0)
);
CREATE TRIGGER IF NOT EXISTS ai_document_drafts_erasure_insert
BEFORE INSERT ON ai_document_drafts
WHEN EXISTS (SELECT 1 FROM ai_document_erasure_fences WHERE tenant_id=NEW.tenant_id)
BEGIN
 SELECT RAISE(ABORT,'document_tenant_erasure_fenced');
END;
CREATE TRIGGER IF NOT EXISTS ai_document_drafts_erasure_update
BEFORE UPDATE ON ai_document_drafts
WHEN EXISTS (SELECT 1 FROM ai_document_erasure_fences WHERE tenant_id=NEW.tenant_id)
BEGIN
 SELECT RAISE(ABORT,'document_tenant_erasure_fenced');
END;
CREATE TRIGGER IF NOT EXISTS ai_document_export_jobs_erasure_insert
BEFORE INSERT ON ai_document_export_jobs
WHEN EXISTS (SELECT 1 FROM ai_document_erasure_fences WHERE tenant_id=NEW.tenant_id)
BEGIN
 SELECT RAISE(ABORT,'document_tenant_erasure_fenced');
END;
CREATE TRIGGER IF NOT EXISTS ai_document_export_jobs_erasure_update
BEFORE UPDATE ON ai_document_export_jobs
WHEN EXISTS (SELECT 1 FROM ai_document_erasure_fences WHERE tenant_id=NEW.tenant_id)
BEGIN
 SELECT RAISE(ABORT,'document_tenant_erasure_fenced');
END;
CREATE TRIGGER IF NOT EXISTS ai_document_export_quota_erasure_insert
BEFORE INSERT ON ai_document_export_quota
WHEN EXISTS (SELECT 1 FROM ai_document_erasure_fences WHERE tenant_id=NEW.tenant_id)
BEGIN
 SELECT RAISE(ABORT,'document_tenant_erasure_fenced');
END;
CREATE TRIGGER IF NOT EXISTS ai_document_export_quota_erasure_update
BEFORE UPDATE ON ai_document_export_quota
WHEN EXISTS (SELECT 1 FROM ai_document_erasure_fences WHERE tenant_id=NEW.tenant_id)
BEGIN
 SELECT RAISE(ABORT,'document_tenant_erasure_fenced');
END;
