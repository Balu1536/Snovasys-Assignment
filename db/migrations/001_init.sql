-- SaveSlot Initial Schema
-- Enforces seat integrity (G1, G5), finite-state transitions (G2),
-- and booking idempotency (G3) directly at the PostgreSQL layer.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) > 0),
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organizer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
  category TEXT,
  event_date TIMESTAMPTZ,
  venue TEXT,
  total_capacity INT NOT NULL CHECK (total_capacity > 0),
  available_seats INT NOT NULL CHECK (available_seats >= 0 AND available_seats <= total_capacity),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS holds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seat_count INT NOT NULL CHECK (seat_count > 0),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'CONFIRMED', 'CANCELLED', 'EXPIRED')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Sub-millisecond lookup for lazy expiry and background sweeping (G2)
CREATE INDEX IF NOT EXISTS idx_holds_active_expiry
  ON holds (event_id, expires_at)
  WHERE status = 'ACTIVE';

-- Fast lookup for a user's active holds across events
CREATE INDEX IF NOT EXISTS idx_holds_user_active
  ON holds (user_id, event_id, created_at DESC)
  WHERE status = 'ACTIVE';

CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hold_id UUID UNIQUE NOT NULL REFERENCES holds(id) ON DELETE RESTRICT,
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seat_count INT NOT NULL CHECK (seat_count > 0),
  idempotency_key TEXT NOT NULL CHECK (char_length(trim(idempotency_key)) > 0),
  status TEXT NOT NULL CHECK (status IN ('CONFIRMED', 'CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_bookings_user_created
  ON bookings (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_bookings_event_confirmed
  ON bookings (event_id)
  WHERE status = 'CONFIRMED';
