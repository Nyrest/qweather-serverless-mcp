CREATE TABLE weather_webhooks (
  id TEXT PRIMARY KEY,
  principal TEXT NOT NULL,
  token_id TEXT,
  oauth_grant TEXT,
  resource TEXT NOT NULL,
  source_ip TEXT NOT NULL,
  location TEXT NOT NULL,
  callback_url TEXT NOT NULL,
  secret TEXT NOT NULL,
  old_secret TEXT,
  rotated_until INTEGER,
  verified_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_event_id INTEGER NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX weather_webhooks_due ON weather_webhooks(retry_at, expires_at);
CREATE INDEX weather_webhooks_principal ON weather_webhooks(principal);
