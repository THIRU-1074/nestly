-- Nestly schema. Every business table carries pg_id (the SaaS tenant = one PG).
-- Repositories always filter by pg_id taken from the authenticated principal.
-- Timestamps are ISO-8601 UTC text; dates are YYYY-MM-DD text; money is integer rupees.

CREATE TABLE platform_admins (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

CREATE TABLE pgs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT NOT NULL UNIQUE,              -- "SRV", prefix of member codes
  name        TEXT NOT NULL,
  accent      TEXT NOT NULL DEFAULT '#0F766E',
  city        TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED')),
  settings    TEXT NOT NULL DEFAULT '{}',        -- JSON PgSettings minus name/accent/city
  member_seq  INTEGER NOT NULL DEFAULT 0,        -- last issued member number
  created_at  TEXT NOT NULL
);

CREATE TABLE members (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id         INTEGER NOT NULL REFERENCES pgs(id),
  member_code   TEXT NOT NULL UNIQUE COLLATE NOCASE,   -- "SRV-0042"
  full_name     TEXT NOT NULL,
  display_name  TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('PG_OWNER','PG_MANAGER','KITCHEN_STAFF','RESIDENT')),
  status        TEXT NOT NULL CHECK (status IN ('INVITED','ACTIVE','INACTIVE')),
  password_hash TEXT,
  invite_hash   TEXT,                -- SHA-256 hex of the one-time invite code
  invite_expires_at TEXT,
  monthly_rent  INTEGER NOT NULL DEFAULT 0,
  joined_on     TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX members_pg ON members(pg_id, status);
CREATE UNIQUE INDEX members_invite ON members(invite_hash) WHERE invite_hash IS NOT NULL;

-- PII lives apart so no resident-facing query can join it by accident.
CREATE TABLE member_pii (
  member_id         INTEGER PRIMARY KEY REFERENCES members(id),
  pg_id             INTEGER NOT NULL REFERENCES pgs(id),
  phone             TEXT NOT NULL DEFAULT '',
  email             TEXT NOT NULL DEFAULT '',
  home_address      TEXT NOT NULL DEFAULT '',
  emergency_contact TEXT NOT NULL DEFAULT '',
  id_proof_type     TEXT NOT NULL DEFAULT '',
  id_proof_number   TEXT NOT NULL DEFAULT ''
);

CREATE TABLE devices (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id       INTEGER NOT NULL REFERENCES pgs(id),
  member_id   INTEGER NOT NULL REFERENCES members(id),
  fingerprint TEXT NOT NULL,          -- SHA-256 hex of the SPKI public key
  public_key  TEXT NOT NULL,          -- base64 SPKI
  label       TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('PENDING','ACTIVE','REJECTED','REVOKED')),
  created_at  TEXT NOT NULL,
  decided_at  TEXT,
  decided_by  INTEGER                 -- member id, or NULL for platform admin
);
CREATE INDEX devices_member ON devices(member_id, status);
CREATE INDEX devices_pg ON devices(pg_id, status);
-- At most one active device per member.
CREATE UNIQUE INDEX devices_one_active ON devices(member_id) WHERE status = 'ACTIVE';

CREATE TABLE rooms (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id        INTEGER NOT NULL REFERENCES pgs(id),
  label        TEXT NOT NULL,
  floor        INTEGER NOT NULL DEFAULT 0,
  kind         TEXT NOT NULL CHECK (kind IN ('AC','NON_AC')),
  capacity     INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 20),
  rent_per_bed INTEGER NOT NULL DEFAULT 0,
  UNIQUE (pg_id, label)
);

CREATE TABLE allotments (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id     INTEGER NOT NULL REFERENCES pgs(id),
  member_id INTEGER NOT NULL REFERENCES members(id),
  room_id   INTEGER NOT NULL REFERENCES rooms(id),
  from_date TEXT NOT NULL,
  to_date   TEXT                      -- NULL = current
);
CREATE UNIQUE INDEX allotments_current ON allotments(member_id) WHERE to_date IS NULL;
CREATE INDEX allotments_room ON allotments(room_id, to_date);

CREATE TABLE files (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id        INTEGER NOT NULL REFERENCES pgs(id),
  uploaded_by  INTEGER NOT NULL REFERENCES members(id),
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL,
  data         BLOB NOT NULL,
  created_at   TEXT NOT NULL
);
CREATE INDEX files_pg ON files(pg_id);

CREATE TABLE audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id      INTEGER,                 -- NULL for platform-level actions
  actor_id   INTEGER,                 -- member id; NULL for platform admin/system
  action     TEXT NOT NULL,           -- e.g. DEVICE_APPROVED, RENT_APPROVED
  detail     TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX audit_pg ON audit_log(pg_id, id);

-- ---------------------------------------------------------------- complaints
CREATE TABLE complaints (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id         INTEGER NOT NULL REFERENCES pgs(id),
  raised_by     INTEGER NOT NULL REFERENCES members(id),
  assignee_id   INTEGER REFERENCES members(id),
  category      TEXT NOT NULL,
  title         TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  priority      TEXT NOT NULL CHECK (priority IN ('LOW','MEDIUM','HIGH')),
  status        TEXT NOT NULL CHECK (status IN ('OPEN','IN_PROGRESS','RESOLVED','CLOSED')),
  photo_file_id INTEGER REFERENCES files(id),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  resolved_at   TEXT
);
CREATE INDEX complaints_pg ON complaints(pg_id, status);

CREATE TABLE complaint_comments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id         INTEGER NOT NULL REFERENCES pgs(id),
  complaint_id  INTEGER NOT NULL REFERENCES complaints(id),
  author_id     INTEGER NOT NULL REFERENCES members(id),
  body          TEXT NOT NULL,
  status_change TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX complaint_comments_c ON complaint_comments(complaint_id);

-- ---------------------------------------------------------------- meals
CREATE TABLE meal_patterns (
  member_id INTEGER PRIMARY KEY REFERENCES members(id),
  pg_id     INTEGER NOT NULL REFERENCES pgs(id),
  pattern   TEXT NOT NULL             -- JSON WeeklyPattern
);

CREATE TABLE meal_overrides (
  pg_id     INTEGER NOT NULL REFERENCES pgs(id),
  member_id INTEGER NOT NULL REFERENCES members(id),
  date      TEXT NOT NULL,
  meal      TEXT NOT NULL CHECK (meal IN ('BREAKFAST','LUNCH','DINNER')),
  status    TEXT NOT NULL CHECK (status IN ('IN','OUT')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (member_id, date, meal)
);
CREATE INDEX meal_overrides_pg ON meal_overrides(pg_id, date);

CREATE TABLE meal_leaves (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id      INTEGER NOT NULL REFERENCES pgs(id),
  member_id  INTEGER NOT NULL REFERENCES members(id),
  from_date  TEXT NOT NULL,
  to_date    TEXT NOT NULL,
  reason     TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX meal_leaves_pg ON meal_leaves(pg_id, from_date, to_date);

-- Frozen headcounts: when a meal locks, each member's resolved status is snapshotted so later
-- pattern edits cannot change history (used for stats and the kitchen view).
CREATE TABLE meal_snapshots (
  pg_id     INTEGER NOT NULL REFERENCES pgs(id),
  member_id INTEGER NOT NULL REFERENCES members(id),
  date      TEXT NOT NULL,
  meal      TEXT NOT NULL,
  status    TEXT NOT NULL CHECK (status IN ('IN','OUT')),
  PRIMARY KEY (member_id, date, meal)
);
CREATE INDEX meal_snapshots_pg ON meal_snapshots(pg_id, date, meal);

-- ---------------------------------------------------------------- rent
CREATE TABLE rent_dues (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id      INTEGER NOT NULL REFERENCES pgs(id),
  member_id  INTEGER NOT NULL REFERENCES members(id),
  period     TEXT NOT NULL,           -- YYYY-MM
  kind       TEXT NOT NULL DEFAULT 'RENT' CHECK (kind IN ('RENT','EXTRA')),
  amount     INTEGER NOT NULL CHECK (amount > 0),
  due_date   TEXT NOT NULL,
  note       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX rent_dues_one_rent ON rent_dues(member_id, period) WHERE kind = 'RENT';
CREATE INDEX rent_dues_pg ON rent_dues(pg_id, period);

CREATE TABLE rent_payments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id         INTEGER NOT NULL REFERENCES pgs(id),
  due_id        INTEGER NOT NULL REFERENCES rent_dues(id),
  member_id     INTEGER NOT NULL REFERENCES members(id),
  amount        INTEGER NOT NULL CHECK (amount > 0),
  method        TEXT NOT NULL CHECK (method IN ('UPI','CASH','BANK_TRANSFER','CHEQUE')),
  utr           TEXT NOT NULL DEFAULT '',
  paid_on       TEXT NOT NULL,
  proof_file_id INTEGER NOT NULL REFERENCES files(id),
  status        TEXT NOT NULL CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  reject_reason TEXT,
  reviewed_by   INTEGER REFERENCES members(id),
  reviewed_at   TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX rent_payments_pg ON rent_payments(pg_id, status);
-- A UTR can only be claimed once per PG unless that claim was rejected.
CREATE UNIQUE INDEX rent_payments_utr ON rent_payments(pg_id, utr) WHERE utr <> '' AND status <> 'REJECTED';

-- ---------------------------------------------------------------- menu
CREATE TABLE menu_items (
  pg_id      INTEGER NOT NULL REFERENCES pgs(id),
  week_start TEXT NOT NULL,           -- Monday
  day        TEXT NOT NULL CHECK (day IN ('MON','TUE','WED','THU','FRI','SAT','SUN')),
  meal       TEXT NOT NULL CHECK (meal IN ('BREAKFAST','LUNCH','DINNER')),
  dishes     TEXT NOT NULL,
  PRIMARY KEY (pg_id, week_start, day, meal)
);

-- Template used when a week has no explicit menu.
CREATE TABLE menu_default (
  pg_id  INTEGER NOT NULL REFERENCES pgs(id),
  day    TEXT NOT NULL,
  meal   TEXT NOT NULL,
  dishes TEXT NOT NULL,
  PRIMARY KEY (pg_id, day, meal)
);

CREATE TABLE polls (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id      INTEGER NOT NULL REFERENCES pgs(id),
  question   TEXT NOT NULL,
  closes_at  TEXT NOT NULL,
  closed     INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER NOT NULL REFERENCES members(id),
  created_at TEXT NOT NULL
);
CREATE INDEX polls_pg ON polls(pg_id, closed);

CREATE TABLE poll_options (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  poll_id INTEGER NOT NULL REFERENCES polls(id),
  label   TEXT NOT NULL,
  ord     INTEGER NOT NULL
);

CREATE TABLE poll_votes (
  poll_id   INTEGER NOT NULL REFERENCES polls(id),
  member_id INTEGER NOT NULL REFERENCES members(id),
  option_id INTEGER NOT NULL REFERENCES poll_options(id),
  voted_at  TEXT NOT NULL,
  PRIMARY KEY (poll_id, member_id)
);

CREATE TABLE meal_feedback (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id      INTEGER NOT NULL REFERENCES pgs(id),
  member_id  INTEGER NOT NULL REFERENCES members(id),
  date       TEXT NOT NULL,
  meal       TEXT NOT NULL,
  rating     INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE (member_id, date, meal)
);
CREATE INDEX meal_feedback_pg ON meal_feedback(pg_id, date);

-- ---------------------------------------------------------------- hubs
CREATE TABLE hub_resources (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id       INTEGER NOT NULL REFERENCES pgs(id),
  hub         TEXT NOT NULL CHECK (hub IN ('WORKSPACE','PLAY')),
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT '',
  capacity    INTEGER NOT NULL DEFAULT 1,
  description TEXT NOT NULL DEFAULT '',
  active      INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX hub_resources_pg ON hub_resources(pg_id, hub);

CREATE TABLE hub_bookings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id       INTEGER NOT NULL REFERENCES pgs(id),
  resource_id INTEGER NOT NULL REFERENCES hub_resources(id),
  member_id   INTEGER NOT NULL REFERENCES members(id),
  date        TEXT NOT NULL,
  start_time  TEXT NOT NULL,
  end_time    TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);
CREATE INDEX hub_bookings_res ON hub_bookings(resource_id, date);

CREATE TABLE tournaments (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id                   INTEGER NOT NULL REFERENCES pgs(id),
  name                    TEXT NOT NULL,
  game                    TEXT NOT NULL,
  description             TEXT NOT NULL DEFAULT '',
  status                  TEXT NOT NULL CHECK (status IN ('REGISTRATION','IN_PROGRESS','COMPLETED','CANCELLED')),
  max_players             INTEGER NOT NULL CHECK (max_players BETWEEN 2 AND 64),
  registration_closes_at  TEXT NOT NULL,
  starts_at               TEXT NOT NULL,
  rounds                  INTEGER NOT NULL DEFAULT 0,
  winner_id               INTEGER REFERENCES members(id),
  created_by              INTEGER NOT NULL REFERENCES members(id),
  created_at              TEXT NOT NULL
);
CREATE INDEX tournaments_pg ON tournaments(pg_id, status);

CREATE TABLE tournament_players (
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id),
  member_id     INTEGER NOT NULL REFERENCES members(id),
  registered_at TEXT NOT NULL,
  PRIMARY KEY (tournament_id, member_id)
);

CREATE TABLE tournament_matches (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id),
  round         INTEGER NOT NULL,
  slot          INTEGER NOT NULL,
  p1_id         INTEGER REFERENCES members(id),
  p2_id         INTEGER REFERENCES members(id),
  winner_id     INTEGER REFERENCES members(id),
  score         TEXT NOT NULL DEFAULT '',
  UNIQUE (tournament_id, round, slot)
);

-- ---------------------------------------------------------------- chat
CREATE TABLE chat_channels (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id      INTEGER NOT NULL REFERENCES pgs(id),
  kind       TEXT NOT NULL CHECK (kind IN ('GENERAL','ANNOUNCEMENTS','DM')),
  dm_key     TEXT,                    -- "<minMemberId>:<maxMemberId>" for DMs
  created_at TEXT NOT NULL,
  UNIQUE (pg_id, dm_key)
);
CREATE INDEX chat_channels_pg ON chat_channels(pg_id, kind);

CREATE TABLE chat_members (
  channel_id   INTEGER NOT NULL REFERENCES chat_channels(id),
  member_id    INTEGER NOT NULL REFERENCES members(id),
  last_read_id INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (channel_id, member_id)
);

CREATE TABLE chat_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id      INTEGER NOT NULL REFERENCES pgs(id),
  channel_id INTEGER NOT NULL REFERENCES chat_channels(id),
  author_id  INTEGER NOT NULL REFERENCES members(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX chat_messages_ch ON chat_messages(channel_id, id);
