CREATE TABLE admin (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL
);

CREATE TABLE admin_sessions (
  digest TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE TABLE gateway_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  cache_enabled INTEGER NOT NULL DEFAULT 1,
  events_enabled INTEGER NOT NULL DEFAULT 0,
  event_locations TEXT NOT NULL DEFAULT '[]'
);
INSERT INTO gateway_settings (id) VALUES (1);

CREATE TABLE upstream_credentials (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('api-key', 'jwt')),
  host TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  encrypted_secret TEXT NOT NULL,
  developer_id TEXT,
  project_id TEXT,
  credential_id TEXT
);

CREATE TABLE access_tokens (
  id TEXT PRIMARY KEY,
  digest TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,
  api_access INTEGER NOT NULL,
  mcp_access INTEGER NOT NULL,
  tools TEXT NOT NULL,
  ip_whitelist TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE oauth_clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,
  auth_method TEXT NOT NULL,
  secret_digest TEXT
);

CREATE TABLE oauth_pending (
  id TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  request_json TEXT NOT NULL
);

CREATE TABLE oauth_codes (
  digest TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  challenge TEXT NOT NULL,
  resource TEXT NOT NULL,
  token_id TEXT REFERENCES access_tokens(id) ON DELETE CASCADE
);

CREATE TABLE oauth_tokens (
  digest TEXT PRIMARY KEY,
  refresh_digest TEXT UNIQUE NOT NULL,
  expires_at INTEGER NOT NULL,
  refresh_expires_at INTEGER NOT NULL,
  client_id TEXT NOT NULL,
  resource TEXT NOT NULL,
  token_id TEXT REFERENCES access_tokens(id) ON DELETE CASCADE
);

CREATE TABLE weather_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  location TEXT NOT NULL,
  alert_id TEXT NOT NULL,
  observed_at INTEGER NOT NULL,
  timestamp TEXT NOT NULL,
  payload TEXT NOT NULL,
  UNIQUE(location, alert_id)
);
CREATE INDEX weather_events_location ON weather_events(location, id);
CREATE INDEX weather_events_retention ON weather_events(observed_at);
