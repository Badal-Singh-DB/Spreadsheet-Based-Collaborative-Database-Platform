CREATE TABLE IF NOT EXISTS ledger_workbook (
  id integer PRIMARY KEY CHECK (id = 1),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  document jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS ledger_members (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  password_hash text NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS ledger_single_owner
  ON ledger_members (role) WHERE role = 'owner';

CREATE TABLE IF NOT EXISTS ledger_sessions (
  token text PRIMARY KEY,
  member_id uuid NOT NULL REFERENCES ledger_members (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS ledger_session_expiration ON ledger_sessions (expires_at);

CREATE TABLE IF NOT EXISTS ledger_activity (
  revision integer PRIMARY KEY,
  actor text NOT NULL,
  action text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
