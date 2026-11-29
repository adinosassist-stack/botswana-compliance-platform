-- New registrations only; no historical consent backfill.
CREATE TABLE IF NOT EXISTS registration_legal_acceptances(
 tenant_id TEXT NOT NULL,
 user_id TEXT NOT NULL,
 terms_version TEXT NOT NULL CHECK(length(terms_version) BETWEEN 1 AND 40),
 privacy_version TEXT NOT NULL CHECK(length(privacy_version) BETWEEN 1 AND 40),
 terms_sha256 TEXT NOT NULL CHECK(length(terms_sha256)=64 AND terms_sha256 NOT GLOB '*[^0-9a-f]*'),
 privacy_sha256 TEXT NOT NULL CHECK(length(privacy_sha256)=64 AND privacy_sha256 NOT GLOB '*[^0-9a-f]*'),
 accepted INTEGER NOT NULL DEFAULT 1 CHECK(accepted=1),
 accepted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(tenant_id,user_id,terms_version,privacy_version),
 FOREIGN KEY(tenant_id,user_id) REFERENCES memberships(tenant_id,user_id) ON DELETE CASCADE
);
CREATE TRIGGER IF NOT EXISTS registration_legal_acceptances_no_update
BEFORE UPDATE ON registration_legal_acceptances BEGIN
 SELECT RAISE(ABORT,'registration_legal_acceptance_immutable');
END;
