ALTER TABLE gateway_settings ADD COLUMN event_interval INTEGER NOT NULL DEFAULT 15;
ALTER TABLE gateway_settings ADD COLUMN event_anchor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gateway_settings ADD COLUMN event_timezone TEXT NOT NULL DEFAULT 'UTC';
