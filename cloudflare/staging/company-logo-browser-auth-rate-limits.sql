-- Isolated Company Logo browser staging only.
CREATE TABLE auth_rate_limits (
  key_hash TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  count INTEGER NOT NULL CHECK (count >= 0),
  window_start INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);
