-- The booking service creates these tables itself when it starts.
CREATE TABLE IF NOT EXISTS bookings (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL,           -- a visitor's demo code: each code is its own demo
  slot_id     text NOT NULL,
  request_key uuid NOT NULL UNIQUE,    -- one key for each booking window
  status      text NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'confirmed', 'expired', 'cancelled')),
  expires_at  timestamptz NOT NULL,
  reference   text UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'confirmed') = (reference IS NOT NULL))
);
-- The database itself refuses a second hold or booking of one slot in one demo.
CREATE UNIQUE INDEX IF NOT EXISTS one_active_booking ON bookings (code, slot_id) WHERE status IN ('held', 'confirmed');
CREATE INDEX IF NOT EXISTS bookings_by_age ON bookings (created_at);
