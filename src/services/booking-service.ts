import type { PoolClient } from "pg";
import { withTransaction } from "../lib/db";
import {
  ConflictError,
  ForbiddenError,
  GoneError,
  NotFoundError,
  ValidationError,
} from "../lib/errors";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function assertUuid(value: string, fieldName: string): void {
  if (typeof value !== "string" || !UUID_REGEX.test(value)) {
    throw new ValidationError(`${fieldName} must be a valid UUID.`);
  }
}

export type HoldStatus = "ACTIVE" | "CONFIRMED" | "CANCELLED" | "EXPIRED";
export type BookingStatus = "CONFIRMED" | "CANCELLED";

export interface HoldRecord {
  id: string;
  event_id: string;
  user_id: string;
  seat_count: number;
  status: HoldStatus;
  expires_at: string;
  created_at: string;
}

export interface BookingRecord {
  id: string;
  hold_id: string;
  event_id: string;
  user_id: string;
  seat_count: number;
  idempotency_key: string;
  status: BookingStatus;
  created_at: string;
}

export interface ConfirmHoldResult {
  booking: BookingRecord;
  created: boolean;
}

export interface UserHoldDetail extends HoldRecord {
  event_name: string;
  event_category: string | null;
  event_date: string | null;
  event_venue: string | null;
}

export interface UserBookingDetail extends BookingRecord {
  event_name: string;
  event_category: string | null;
  event_date: string | null;
  event_venue: string | null;
}

/**
 * G2: Atomically transitions expired ACTIVE holds to EXPIRED and restores
 * their seats to events.available_seats.
 * Locks target hold rows in deterministic (event_id, id) order to avoid deadlocks.
 */
export async function reclaimExpiredHolds(
  client: PoolClient,
  eventId?: string
): Promise<number> {
  if (eventId !== undefined) {
    assertUuid(eventId, "eventId");
  }

  const { rows } = await client.query<{ reclaimed_count: number }>(
    `WITH target_holds AS (
       SELECT id
       FROM holds
       WHERE status = 'ACTIVE'
         AND expires_at <= NOW()
         AND ($1::uuid IS NULL OR event_id = $1)
       ORDER BY event_id, id
       FOR UPDATE
     ),
     expired AS (
       UPDATE holds h
       SET status = 'EXPIRED'
       FROM target_holds th
       WHERE h.id = th.id
       RETURNING h.event_id, h.seat_count
     ),
     totals AS (
       SELECT event_id, SUM(seat_count)::int AS seats_to_restore
       FROM expired
       GROUP BY event_id
     ),
     restored AS (
       UPDATE events e
       SET available_seats = e.available_seats + t.seats_to_restore
       FROM totals t
       WHERE e.id = t.event_id
       RETURNING e.id
     )
     SELECT (SELECT COUNT(*)::int FROM expired) AS reclaimed_count`,
    [eventId ?? null]
  );

  return rows[0]?.reclaimed_count ?? 0;
}

/**
 * G1 & G2: Reclaims expired holds for the target event, then performs an atomic
 * conditional decrement of events.available_seats inside a single transaction.
 * MED-1: Rejects if the user already holds an active seat for this event.
 */
export async function placeSeatHold(
  userId: string,
  eventId: string,
  seatCount: number
): Promise<HoldRecord> {
  assertUuid(userId, "userId");
  assertUuid(eventId, "eventId");

  if (!Number.isInteger(seatCount) || seatCount < 1) {
    throw new ValidationError("seatCount must be an integer >= 1.");
  }

  return withTransaction(async (client) => {
    await reclaimExpiredHolds(client, eventId);

    const updateRes = await client.query<{ id: string; available_seats: number }>(
      `UPDATE events
       SET available_seats = available_seats - $2
       WHERE id = $1 AND available_seats >= $2
       RETURNING id, available_seats`,
      [eventId, seatCount]
    );

    if (updateRes.rowCount === 0) {
      const existsRes = await client.query<{ id: string }>(
        "SELECT id FROM events WHERE id = $1",
        [eventId]
      );
      if (existsRes.rowCount === 0) {
        throw new NotFoundError("Event not found.");
      }
      throw new ConflictError(
        "Those seats were just claimed by another user. Updated availability is shown."
      );
    }

    const holdRes = await client.query<HoldRecord>(
      `INSERT INTO holds (event_id, user_id, seat_count, status, expires_at)
       VALUES ($1, $2, $3, 'ACTIVE', NOW() + INTERVAL '2 minutes')
       RETURNING *`,
      [eventId, userId, seatCount]
    );

    return holdRes.rows[0];
  });
}

type ConfirmOutcome =
  | { kind: "CREATED"; booking: BookingRecord }
  | { kind: "EXISTING"; booking: BookingRecord }
  | { kind: "EXPIRED" };

/**
 * G2, G3, G4, G5:
 * - Requires non-empty idempotencyKey (400).
 * - Handles concurrent duplicate confirms with the same key via FOR UPDATE + re-check (200 OK).
 * - Rejects reusing an idempotencyKey across different hold IDs (409).
 * - Verifies server-side hold ownership (403).
 * - Persists hold expiry + seat restoration BEFORE returning 410 Gone.
 */
export async function confirmHold(
  userId: string,
  holdId: string,
  idempotencyKey: string
): Promise<ConfirmHoldResult> {
  assertUuid(userId, "userId");
  assertUuid(holdId, "holdId");

  const normalizedKey =
    typeof idempotencyKey === "string" ? idempotencyKey.trim() : "";
  if (!normalizedKey) {
    throw new ValidationError("Idempotency-Key header is required.");
  }

  const outcome = await withTransaction<ConfirmOutcome>(async (client) => {
    const initialLookup = await client.query<BookingRecord>(
      `SELECT *
       FROM bookings
       WHERE user_id = $1 AND idempotency_key = $2`,
      [userId, normalizedKey]
    );
    if (initialLookup.rowCount && initialLookup.rowCount > 0) {
      const existing = initialLookup.rows[0];
      if (existing.hold_id !== holdId) {
        throw new ConflictError(
          "Idempotency-Key was already used for a different hold."
        );
      }
      return { kind: "EXISTING", booking: existing };
    }

    const holdRes = await client.query<HoldRecord & { is_expired: boolean }>(
      `SELECT *, (expires_at <= NOW()) AS is_expired
       FROM holds
       WHERE id = $1
       FOR UPDATE`,
      [holdId]
    );

    if (holdRes.rowCount === 0) {
      throw new NotFoundError("Hold not found.");
    }

    const hold = holdRes.rows[0];

    // G4: Server-side ownership check
    if (hold.user_id !== userId) {
      throw new ForbiddenError("You do not own this hold.");
    }

    // Re-check idempotency key after acquiring FOR UPDATE in case a concurrent
    // request with the same key committed while we waited on the row lock.
    const postLockLookup = await client.query<BookingRecord>(
      `SELECT *
       FROM bookings
       WHERE user_id = $1 AND idempotency_key = $2`,
      [userId, normalizedKey]
    );
    if (postLockLookup.rowCount && postLockLookup.rowCount > 0) {
      const existing = postLockLookup.rows[0];
      if (existing.hold_id !== holdId) {
        throw new ConflictError(
          "Idempotency-Key was already used for a different hold."
        );
      }
      return { kind: "EXISTING", booking: existing };
    }

    if (hold.status === "CONFIRMED") {
      throw new ConflictError(
        "Hold already confirmed with a different idempotency key."
      );
    }

    if (hold.status !== "ACTIVE") {
      throw new ConflictError("Hold is no longer active.");
    }

    // G2: If TTL lapsed, mark EXPIRED & restore seats, then commit before throwing 410
    if (hold.is_expired) {
      await client.query("UPDATE holds SET status = 'EXPIRED' WHERE id = $1", [
        hold.id,
      ]);
      await client.query(
        "UPDATE events SET available_seats = available_seats + $2 WHERE id = $1",
        [hold.event_id, hold.seat_count]
      );
      return { kind: "EXPIRED" };
    }

    await client.query("UPDATE holds SET status = 'CONFIRMED' WHERE id = $1", [
      hold.id,
    ]);

    const bookingRes = await client.query<BookingRecord>(
      `INSERT INTO bookings (
         hold_id, event_id, user_id, seat_count, idempotency_key, status
       )
       VALUES ($1, $2, $3, $4, $5, 'CONFIRMED')
       RETURNING *`,
      [hold.id, hold.event_id, userId, hold.seat_count, normalizedKey]
    );

    return { kind: "CREATED", booking: bookingRes.rows[0] };
  });

  if (outcome.kind === "EXPIRED") {
    throw new GoneError(
      "Your 2-minute hold expired and the seats were returned to the event."
    );
  }

  return {
    booking: outcome.booking,
    created: outcome.kind === "CREATED",
  };
}

/**
 * G4 & G5: Releases an ACTIVE hold owned by userId and restores seats atomically.
 */
export async function cancelHold(
  userId: string,
  holdId: string
): Promise<HoldRecord> {
  assertUuid(userId, "userId");
  assertUuid(holdId, "holdId");

  return withTransaction(async (client) => {
    const holdRes = await client.query<HoldRecord>(
      "SELECT * FROM holds WHERE id = $1 FOR UPDATE",
      [holdId]
    );

    if (holdRes.rowCount === 0) {
      throw new NotFoundError("Hold not found.");
    }

    const hold = holdRes.rows[0];
    if (hold.user_id !== userId) {
      throw new ForbiddenError("You do not own this hold.");
    }

    if (hold.status !== "ACTIVE") {
      throw new ConflictError("Hold is no longer active.");
    }

    const updatedRes = await client.query<HoldRecord>(
      "UPDATE holds SET status = 'CANCELLED' WHERE id = $1 RETURNING *",
      [hold.id]
    );

    await client.query(
      "UPDATE events SET available_seats = available_seats + $2 WHERE id = $1",
      [hold.event_id, hold.seat_count]
    );

    return updatedRes.rows[0];
  });
}

/**
 * G4 & G5: Cancels a CONFIRMED booking owned by userId and restores seats atomically.
 */
export async function cancelBooking(
  userId: string,
  bookingId: string
): Promise<BookingRecord> {
  assertUuid(userId, "userId");
  assertUuid(bookingId, "bookingId");

  return withTransaction(async (client) => {
    const bookingRes = await client.query<BookingRecord>(
      "SELECT * FROM bookings WHERE id = $1 FOR UPDATE",
      [bookingId]
    );

    if (bookingRes.rowCount === 0) {
      throw new NotFoundError("Booking not found.");
    }

    const booking = bookingRes.rows[0];
    if (booking.user_id !== userId) {
      throw new ForbiddenError("You do not own this booking.");
    }

    if (booking.status !== "CONFIRMED") {
      throw new ConflictError("Booking is already cancelled.");
    }

    const updatedRes = await client.query<BookingRecord>(
      "UPDATE bookings SET status = 'CANCELLED' WHERE id = $1 RETURNING *",
      [booking.id]
    );

    await client.query(
      "UPDATE events SET available_seats = available_seats + $2 WHERE id = $1",
      [booking.event_id, booking.seat_count]
    );

    return updatedRes.rows[0];
  });
}

export async function getUserHoldsAndBookings(userId: string): Promise<{
  activeHolds: UserHoldDetail[];
  bookings: UserBookingDetail[];
}> {
  assertUuid(userId, "userId");

  // HIGH-4: Run the write transaction (reclaim) separately, then read-only queries
  // outside any transaction to avoid holding a write lock during two plain SELECTs.
  const client = await (await import("../lib/db")).getPool().connect();
  try {
    await client.query("BEGIN");
    await reclaimExpiredHolds(client);
    await client.query("COMMIT");
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch { /* ignore */ }
    throw err;
  } finally {
    client.release();
  }

  // Plain reads — no transaction needed.
  const { pool } = await import("../lib/db");

  const { rows: activeHolds } = await pool.query<UserHoldDetail>(
    `SELECT h.*,
            e.name AS event_name,
            e.category AS event_category,
            e.event_date,
            e.venue AS event_venue
     FROM holds h
     JOIN events e ON e.id = h.event_id
     WHERE h.user_id = $1
       AND h.status = 'ACTIVE'
       AND h.expires_at > NOW()
     ORDER BY h.created_at DESC`,
    [userId]
  );

  const { rows: bookings } = await pool.query<UserBookingDetail>(
    `SELECT b.*,
            e.name AS event_name,
            e.category AS event_category,
            e.event_date,
            e.venue AS event_venue
     FROM bookings b
     JOIN events e ON e.id = b.event_id
     WHERE b.user_id = $1
     ORDER BY b.created_at DESC`,
    [userId]
  );

  return { activeHolds, bookings };
}
