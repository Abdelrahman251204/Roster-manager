-- Roster Manager D1 schema v1 (from PRD §5-§6). Applied by the Worker on
-- first request (CREATE TABLE IF NOT EXISTS). Live DB is D1 database
-- `roster-manager`; Supabase mirror schema in supabase/migrations/001_init.sql
-- (see README for why: MCP grant lacks secrets:read, so no key for Worker).
-- Config that the owner edits per room (shift types, quotas, coverage, rules)
-- lives as JSON on rooms, snapshotted onto projects at creation so mid-month
-- edits never silently change a live intake.

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',        -- owner | admin
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,                        -- «كشك ولادة»
  owner_id TEXT NOT NULL REFERENCES accounts(id),
  share_token TEXT UNIQUE NOT NULL,          -- Forms-style public link, regenerable
  share_state TEXT NOT NULL DEFAULT 'open',  -- open | closed
  config_json TEXT NOT NULL,                 -- shiftTypes, shiftHours, daily min/max,
                                             -- perPersonQuota, rules, rotation
  status TEXT NOT NULL DEFAULT 'open',       -- open | closed | archived
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS room_admins (
  room_id TEXT NOT NULL REFERENCES rooms(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  PRIMARY KEY (room_id, account_id)
);
CREATE TABLE IF NOT EXISTS projects (        -- one month in one room
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id),
  name TEXT NOT NULL,
  month TEXT NOT NULL,                       -- '2027-01'
  config_snapshot_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',      -- draft|intake_open|intake_closed|published
  intake_opens_at TEXT,
  intake_closes_at TEXT,
  roster_version INTEGER NOT NULL DEFAULT 0,
  first_day_lock_json TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (room_id, month)
);
CREATE TABLE IF NOT EXISTS people (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id),
  code TEXT NOT NULL,                        -- stable, never reused
  full_name TEXT NOT NULL,                   -- Arabic three-part, as on faculty list
  phone TEXT,                                -- never exported
  protected INTEGER NOT NULL DEFAULT 0,
  mirror_of TEXT REFERENCES people(id),
  mirror_tolerance INTEGER NOT NULL DEFAULT 2,
  excluded INTEGER NOT NULL DEFAULT 0,
  exclude_reason TEXT,                       -- transferred/left; history preserved, restore undoes
  listed INTEGER NOT NULL DEFAULT 1,         -- 0 = self-registered, not on owner's list
  review_status TEXT NOT NULL DEFAULT 'listed', -- listed|pending|approved|rejected|merged
  source TEXT NOT NULL DEFAULT 'owner',      -- owner|self
  merged_into TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,         -- round 4: assignments never change
  filler INTEGER NOT NULL DEFAULT 0,         -- سدّ عجز: prefs ignored, fills coverage deficits last
  custom_json TEXT,                          -- {quotas,exemptions,reason} per person
  invite_token TEXT,                         -- personal invite link token (unique)
  created_at TEXT NOT NULL,
  UNIQUE (room_id, code)
);
CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  person_id TEXT NOT NULL REFERENCES people(id),
  edit_code_hash TEXT NOT NULL,              -- short code, revocable
  edit_code TEXT,                            -- shown to owner/admin for lost-code help (additive)
  submitted_at TEXT NOT NULL,                -- R-18 priority rank
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, person_id)
);
CREATE TABLE IF NOT EXISTS preferences (     -- what the person asked for
  project_id TEXT NOT NULL REFERENCES projects(id),
  person_id TEXT NOT NULL REFERENCES people(id),
  day INTEGER NOT NULL,
  shift TEXT,                                -- L|N|M, NULL when unavailable
  unavailable INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (project_id, person_id, day)
);
CREATE TABLE IF NOT EXISTS assignments (     -- the roster; never overwrites preferences
  project_id TEXT NOT NULL REFERENCES projects(id),
  person_id TEXT NOT NULL REFERENCES people(id),
  day INTEGER NOT NULL,
  shift TEXT NOT NULL,                       -- L|N|M
  department TEXT,                           -- rotation target, when enabled
  source TEXT NOT NULL,                      -- preference|build|manual|import
  version INTEGER NOT NULL,
  PRIMARY KEY (project_id, person_id, day)
);
CREATE TABLE IF NOT EXISTS add_me_requests (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id),
  typed_name TEXT NOT NULL,
  phone TEXT,
  status TEXT NOT NULL DEFAULT 'pending',    -- pending|approved|rejected
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS exceptions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  rule_code TEXT NOT NULL,
  person_id TEXT,
  day INTEGER,
  reason TEXT NOT NULL,                      -- written reason required (PRD §8.4)
  actor_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS export_jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  kind TEXT NOT NULL,                        -- xlsx|pdf|messages|import
  version INTEGER NOT NULL,
  file_hash TEXT,
  diff_json TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  room_id TEXT,
  project_id TEXT,
  actor TEXT,
  action TEXT NOT NULL,
  target TEXT,
  before_json TEXT,
  after_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_people_room ON people(room_id);
CREATE INDEX IF NOT EXISTS idx_pref_project ON preferences(project_id);
CREATE INDEX IF NOT EXISTS idx_assign_project ON assignments(project_id);
CREATE INDEX IF NOT EXISTS idx_audit_room ON audit_log(room_id, created_at);

CREATE TABLE IF NOT EXISTS room_viewers (
  room_id TEXT NOT NULL REFERENCES rooms(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  PRIMARY KEY (room_id, account_id)
);
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id),
  project_id TEXT REFERENCES projects(id),
  kind TEXT NOT NULL,                        -- rule_change | publish
  payload_json TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',    -- pending|approved|rejected
  decided_by TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE TABLE IF NOT EXISTS app_assets (
  idx INTEGER PRIMARY KEY,
  chunk TEXT NOT NULL
);

-- Atomic deploy staging (2026-12-18): new HTML is staged under a content
-- version key and only served after app_pointer flips to it. Legacy
-- app_assets above is retained as the pre-pointer fallback/rollback.
CREATE TABLE IF NOT EXISTS app_assets_v (
  version TEXT NOT NULL,
  idx INTEGER NOT NULL,
  chunk TEXT NOT NULL,
  PRIMARY KEY (version, idx)
);
CREATE TABLE IF NOT EXISTS app_pointer (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version TEXT NOT NULL,
  prev_version TEXT,
  updated_at TEXT NOT NULL
);

-- Hot-path indexes (2026-12-17 scale pass; additive, safe on live data)
CREATE INDEX IF NOT EXISTS idx_projects_room ON projects(room_id, month DESC);
CREATE INDEX IF NOT EXISTS idx_submissions_project ON submissions(project_id);
CREATE INDEX IF NOT EXISTS idx_people_room_excluded ON people(room_id, excluded);
CREATE INDEX IF NOT EXISTS idx_addme_room_status ON add_me_requests(room_id, status);
CREATE INDEX IF NOT EXISTS idx_approvals_room_status ON approvals(room_id, status);
CREATE INDEX IF NOT EXISTS idx_exceptions_project ON exceptions(project_id);
CREATE INDEX IF NOT EXISTS idx_exports_project ON export_jobs(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account_id);
CREATE INDEX IF NOT EXISTS idx_assign_project_day ON assignments(project_id, day, shift);
CREATE INDEX IF NOT EXISTS idx_pref_project_day ON preferences(project_id, day, shift);

-- Group pre-seeds (2026-12-17): owner's faculty group lists, loaded server-side
-- into D1 only (scripts/seed-groups.py + gitignored local seed file). Names are
-- NEVER committed to the public repo or bundled in the frontend.
CREATE TABLE IF NOT EXISTS group_seeds (
  id TEXT PRIMARY KEY,                       -- e.g. G4A
  name TEXT NOT NULL,                        -- room name when creating from seed
  names_json TEXT NOT NULL,                  -- JSON array of full names
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Round 4 invite token unique index (idx_people_invite_token) is created by
-- migrate() AFTER the additive people columns, so live DBs created before
-- invite_token existed do not fail schema application.
