-- Isolated Company Logo browser staging only. Do not add to production migrations.
CREATE TABLE company_logo_browser_staging_identity (
  database_id TEXT PRIMARY KEY CHECK (database_id = '5373c42d-940f-4dcc-9f1e-32acebfd0f1b')
);
INSERT INTO company_logo_browser_staging_identity (database_id)
VALUES ('5373c42d-940f-4dcc-9f1e-32acebfd0f1b');

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  session_generation INTEGER NOT NULL DEFAULT 0,
  onboarding_complete INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE memberships (
  user_id TEXT NOT NULL REFERENCES users(id),
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  role TEXT NOT NULL,
  status TEXT NOT NULL,
  PRIMARY KEY (user_id, tenant_id)
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id),
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  role TEXT NOT NULL,
  session_generation INTEGER NOT NULL,
  csrf_token TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TEXT,
  expires_at TEXT NOT NULL
);
