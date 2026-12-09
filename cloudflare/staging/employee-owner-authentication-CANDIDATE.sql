-- REVIEW CANDIDATE ONLY. Not a production migration and never auto-applied.
-- Target: existing empty bw-employee-self-service-staging D1 only, after checking
-- its identity marker, foreign-key graph and taking a protected recovery bookmark.
-- Execute the statements in one approved atomic D1 batch; rehearse recovery first.
-- Existing rows cause failure BEFORE either auth table can be replaced.
PRAGMA foreign_keys=ON;
CREATE TABLE employee_owner_auth_empty_guard(
 id INTEGER PRIMARY KEY CHECK(id=1),
 identity_count INTEGER NOT NULL CHECK(identity_count=1),
 membership_count INTEGER NOT NULL CHECK(membership_count=0),
 session_count INTEGER NOT NULL CHECK(session_count=0)
);
INSERT INTO employee_owner_auth_empty_guard
 SELECT 1,(SELECT count(*) FROM employee_self_service_staging_identity WHERE id=1 AND database_id='adfa3871-5ecf-4672-8d2f-be9b142d5fc1' AND environment='employee-self-service-isolated'),(SELECT count(*) FROM memberships),(SELECT count(*) FROM sessions);
DROP TABLE sessions;
DROP TABLE memberships;
CREATE TABLE memberships(
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 role TEXT NOT NULL CHECK(role='owner'),
 status TEXT NOT NULL CHECK(status IN ('active','disabled')),
 PRIMARY KEY(user_id,tenant_id)
);
CREATE TABLE sessions(
 token_hash TEXT PRIMARY KEY,
 public_id TEXT NOT NULL UNIQUE,
 user_id TEXT NOT NULL,
 tenant_id TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role='owner'),
 session_generation INTEGER NOT NULL,
 csrf_token TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(user_id,tenant_id) REFERENCES memberships(user_id,tenant_id) ON DELETE CASCADE
);
DROP TABLE employee_owner_auth_empty_guard;
