-- Owners: Calendly users who connected Standing.
CREATE TABLE IF NOT EXISTS owners (
  id TEXT PRIMARY KEY,
  calendly_user_uri TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  timezone TEXT NOT NULL,
  access_enc TEXT NOT NULL,
  refresh_enc TEXT NOT NULL,
  access_expires_at INTEGER NOT NULL,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  rate_backoff INTEGER NOT NULL DEFAULT 0, -- seconds to wait after the next unexplained 429
  refresh_lock_until INTEGER NOT NULL DEFAULT 0, -- one token refresh at a time (real clock, ms)
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Links: one shareable series-booking link per owner event type.
CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
  event_type_uri TEXT NOT NULL,
  event_type_name TEXT NOT NULL,
  max_sessions INTEGER NOT NULL,
  allow_biweekly INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS links_owner ON links(owner_id);

-- Series: one client's booked run of sessions.
CREATE TABLE IF NOT EXISTS series (
  id TEXT PRIMARY KEY,
  link_id TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
  manage_hash TEXT NOT NULL,
  invitee_name TEXT NOT NULL,
  invitee_email TEXT NOT NULL,
  invitee_timezone TEXT NOT NULL,
  request_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  purge_after INTEGER NOT NULL,
  canceled_at INTEGER            -- set when the client cancels the whole series
);
CREATE INDEX IF NOT EXISTS series_link_created ON series(link_id, created_at);

-- Bookings: one Calendly booking per session of a series.
CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  series_id TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  status TEXT NOT NULL,          -- pending | booking | booked | failed | canceled
  event_uri TEXT,
  invitee_uri TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS bookings_pending ON bookings(status, owner_id, start_time);
CREATE INDEX IF NOT EXISTS bookings_series ON bookings(series_id);
CREATE INDEX IF NOT EXISTS bookings_owner_start ON bookings(owner_id, start_time);
