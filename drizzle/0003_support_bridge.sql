CREATE TABLE IF NOT EXISTS support_bridge_rate (
  client TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS support_bridge_rate_expiry ON support_bridge_rate (expires);
