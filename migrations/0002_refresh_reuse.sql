ALTER TABLE oauth_tokens ADD COLUMN grant_id TEXT;
UPDATE oauth_tokens SET grant_id = digest;
CREATE UNIQUE INDEX oauth_grant_id ON oauth_tokens(grant_id);

CREATE TABLE oauth_used_refresh (
  refresh_digest TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES oauth_tokens(grant_id) ON DELETE CASCADE
);
CREATE INDEX oauth_used_refresh_grant ON oauth_used_refresh(grant_id);
