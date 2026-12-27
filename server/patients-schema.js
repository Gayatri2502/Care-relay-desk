// The patients' database, as SQL. The server runs it by itself, and running it again is safe.
export const SCHEMA = String.raw`CREATE TABLE IF NOT EXISTS patients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_mark bytea NOT NULL UNIQUE,       -- keyed fingerprint of the ID number, never the number
  record bytea NOT NULL,               -- encrypted
  demo boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sign_ins (
  token_mark bytea PRIMARY KEY,        -- fingerprint of the cookie, never the cookie
  patient_id uuid NOT NULL REFERENCES patients ON DELETE CASCADE,
  workspace uuid NOT NULL,             -- one browser, so testers never see each other's visits
  code_mark bytea,                     -- NULL once the code was right
  tries int NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS visit_requests (
  id uuid PRIMARY KEY,
  patient_id uuid NOT NULL REFERENCES patients ON DELETE CASCADE,
  workspace uuid NOT NULL,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'booked', 'declined', 'withdrawn')),
  details bytea NOT NULL,              -- encrypted: hospital, type of doctor, day, note, answer
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visit_requests_owner ON visit_requests (patient_id, workspace);

-- Too many sign-ins from one internet address. Only its fingerprint is kept.
CREATE TABLE IF NOT EXISTS attempts (who bytea NOT NULL, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS attempts_who ON attempts (who, at);

-- Who opened or changed what, and when. Rows cannot be changed.
CREATE TABLE IF NOT EXISTS access_log (
  at timestamptz NOT NULL DEFAULT now(),
  patient_id uuid,
  action text NOT NULL
);
CREATE OR REPLACE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'The access log cannot be changed'; END $$;
CREATE OR REPLACE TRIGGER access_log_is_final BEFORE UPDATE OR DELETE OR TRUNCATE ON access_log
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
`;
