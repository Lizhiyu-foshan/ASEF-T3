-- M1-02 ledger schema (SQLite / node:sqlite)
-- Executed by openLedger on every open; all statements are idempotent.

CREATE TABLE IF NOT EXISTS task_owner (
  task_id    TEXT PRIMARY KEY,
  revision   INTEGER NOT NULL,
  run_id     TEXT NOT NULL,
  epoch      INTEGER NOT NULL,
  since_utc  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attempt (
  attempt_id   TEXT PRIMARY KEY,
  task_id      TEXT NOT NULL,
  revision     INTEGER NOT NULL,
  epoch        INTEGER NOT NULL,
  state        TEXT NOT NULL,
  started_utc  TEXT NOT NULL,
  ended_utc    TEXT
);

-- At most one ACTIVE attempt per task.
CREATE UNIQUE INDEX IF NOT EXISTS idx_attempt_one_active_per_task
  ON attempt (task_id)
  WHERE state = 'ACTIVE';

CREATE TABLE IF NOT EXISTS handoff (
  bundle_id     TEXT PRIMARY KEY,
  from_attempt  TEXT NOT NULL,
  to_attempt    TEXT NOT NULL,
  prepared_utc  TEXT NOT NULL,
  consumed_utc  TEXT
);

-- A consumed bundle is recorded at most once across the whole database.
CREATE UNIQUE INDEX IF NOT EXISTS idx_handoff_consumed_once
  ON handoff (consumed_utc)
  WHERE consumed_utc IS NOT NULL;

CREATE TABLE IF NOT EXISTS evidence (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  stream_id      TEXT NOT NULL,
  sequence       INTEGER NOT NULL,
  type           TEXT NOT NULL,
  actor          TEXT NOT NULL,
  payload        TEXT NOT NULL,
  occurred_utc   TEXT NOT NULL,
  previous_hash  TEXT NOT NULL,
  event_hash     TEXT NOT NULL,
  UNIQUE (stream_id, sequence),
  UNIQUE (event_hash)
);

CREATE TABLE IF NOT EXISTS delivery_dedup (
  delivery_id     TEXT PRIMARY KEY,
  payload_hash    TEXT NOT NULL,
  first_seen_utc  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS time_ledger (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id       TEXT NOT NULL,
  category      TEXT NOT NULL CHECK (category IN (
    'DIRECT_CONTROL',
    'APPROVAL',
    'EXCEPTION',
    'ACCEPTANCE',
    'RECOVERY',
    'MAINTENANCE'
  )),
  grade         TEXT NOT NULL CHECK (grade IN ('J0', 'J1', 'J2', 'J3')),
  minutes       REAL NOT NULL CHECK (minutes > 0),
  started_utc   TEXT NOT NULL,
  ended_utc     TEXT NOT NULL,
  evidence_ref  TEXT
);

CREATE TABLE IF NOT EXISTS deployment_lock (
  project    TEXT NOT NULL,
  environment TEXT NOT NULL,
  run_id     TEXT NOT NULL,
  since_utc  TEXT NOT NULL,
  PRIMARY KEY (project, environment)
);
