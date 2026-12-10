-- NodeDeck D1 Schema (Migration 0002: Alert States)

CREATE TABLE IF NOT EXISTS alert_states (
  server_id TEXT NOT NULL,
  alert_type TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 0,
  last_notified_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (server_id, alert_type)
);
