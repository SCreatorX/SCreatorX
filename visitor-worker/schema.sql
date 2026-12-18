CREATE TABLE IF NOT EXISTS location_stats (
  loc_key TEXT PRIMARY KEY,
  city TEXT NOT NULL,
  region TEXT NOT NULL DEFAULT '',
  country_code TEXT NOT NULL DEFAULT '',
  country_name TEXT NOT NULL DEFAULT '',
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  visits INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_location_stats_visits
  ON location_stats (visits DESC);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT OR IGNORE INTO meta (key, value) VALUES ('total_visits', '0');

CREATE TABLE IF NOT EXISTS dedup_bucket (
  fingerprint TEXT PRIMARY KEY,
  seen_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dedup_seen_at
  ON dedup_bucket (seen_at);

CREATE TABLE IF NOT EXISTS visit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  visited_at TEXT NOT NULL,
  country_code TEXT NOT NULL DEFAULT '',
  country_name TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  lat REAL,
  lng REAL,
  ip_prefix TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '/',
  referrer TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_visit_logs_time
  ON visit_logs (visited_at DESC);
