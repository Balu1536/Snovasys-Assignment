import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { resolveDatabaseUrl } from "../src/lib/env";
import { runMigrations } from "../scripts/migrate";

const testDbUrl = resolveDatabaseUrl(true);
const pool = new Pool({ connectionString: testDbUrl, max: 5 });

function assertPgErrorCode(err: unknown, expectedCode: string): void {
  assert.ok(
    typeof err === "object" && err !== null && "code" in err,
    `Expected PostgreSQL error with code ${expectedCode}, got: ${String(err)}`
  );
  assert.equal((err as { code: string }).code, expectedCode);
}

describe("Database Schema & Physical Constraints (S1-S5)", () => {
  let userId: string;
  let eventId: string;

  before(async () => {
    const { rows } = await pool.query<{ current_database: string }>(
      "SELECT current_database()"
    );
    const dbName = rows[0]?.current_database ?? "";
    if (!dbName.toLowerCase().includes("test")) {
      throw new Error(
        `Refusing to run destructive schema tests against non-test database: "${dbName}".`
      );
    }
    await runMigrations(testDbUrl);
  });

  beforeEach(async () => {
    await pool.query(
      "TRUNCATE bookings, holds, events, users RESTART IDENTITY CASCADE"
    );
    const userRes = await pool.query<{ id: string }>(
      `INSERT INTO users (full_name, email, password_hash)
       VALUES ('Schema Tester', 'schema@saveslot.test', 'hash')
       RETURNING id`
    );
    userId = userRes.rows[0].id;

    const eventRes = await pool.query<{ id: string }>(
      `INSERT INTO events (organizer_id, name, total_capacity, available_seats)
       VALUES ($1, 'Constraint Concert', 10, 10)
       RETURNING id`,
      [userId]
    );
    eventId = eventRes.rows[0].id;
  });

  after(async () => {
    await pool.end();
  });

  it("S1: rejects zero or negative event capacity (CHECK 23514)", async () => {
    await assert.rejects(
      () =>
        pool.query(
          `INSERT INTO events (organizer_id, name, total_capacity, available_seats)
           VALUES ($1, 'Zero Seat Show', 0, 0)`,
          [userId]
        ),
      (err) => {
        assertPgErrorCode(err, "23514");
        return true;
      }
    );

    await assert.rejects(
      () =>
        pool.query(
          `INSERT INTO events (organizer_id, name, total_capacity, available_seats)
           VALUES ($1, 'Negative Seat Show', -3, -3)`,
          [userId]
        ),
      (err) => {
        assertPgErrorCode(err, "23514");
        return true;
      }
    );
  });

  it("S2: rejects negative available_seats (CHECK 23514 protecting G1)", async () => {
    await assert.rejects(
      () =>
        pool.query(
          "UPDATE events SET available_seats = -1 WHERE id = $1",
          [eventId]
        ),
      (err) => {
        assertPgErrorCode(err, "23514");
        return true;
      }
    );
  });

  it("S3: rejects available_seats exceeding total_capacity (CHECK 23514 protecting G5)", async () => {
    await assert.rejects(
      () =>
        pool.query(
          "UPDATE events SET available_seats = total_capacity + 1 WHERE id = $1",
          [eventId]
        ),
      (err) => {
        assertPgErrorCode(err, "23514");
        return true;
      }
    );
  });

  it("S4: rejects duplicate (user_id, idempotency_key) in bookings (UNIQUE 23505 protecting G3)", async () => {
    const holdA = await pool.query<{ id: string }>(
      `INSERT INTO holds (event_id, user_id, seat_count, status, expires_at)
       VALUES ($1, $2, 1, 'CONFIRMED', NOW() + INTERVAL '2 minutes')
       RETURNING id`,
      [eventId, userId]
    );
    const holdB = await pool.query<{ id: string }>(
      `INSERT INTO holds (event_id, user_id, seat_count, status, expires_at)
       VALUES ($1, $2, 1, 'CONFIRMED', NOW() + INTERVAL '2 minutes')
       RETURNING id`,
      [eventId, userId]
    );

    await pool.query(
      `INSERT INTO bookings (hold_id, event_id, user_id, seat_count, idempotency_key, status)
       VALUES ($1, $2, $3, 1, 'same-idem-key', 'CONFIRMED')`,
      [holdA.rows[0].id, eventId, userId]
    );

    await assert.rejects(
      () =>
        pool.query(
          `INSERT INTO bookings (hold_id, event_id, user_id, seat_count, idempotency_key, status)
           VALUES ($1, $2, $3, 1, 'same-idem-key', 'CONFIRMED')`,
          [holdB.rows[0].id, eventId, userId]
        ),
      (err) => {
        assertPgErrorCode(err, "23505");
        return true;
      }
    );
  });

  it("S5: rejects two bookings referencing the same hold_id (UNIQUE 23505)", async () => {
    const holdRes = await pool.query<{ id: string }>(
      `INSERT INTO holds (event_id, user_id, seat_count, status, expires_at)
       VALUES ($1, $2, 2, 'CONFIRMED', NOW() + INTERVAL '2 minutes')
       RETURNING id`,
      [eventId, userId]
    );

    await pool.query(
      `INSERT INTO bookings (hold_id, event_id, user_id, seat_count, idempotency_key, status)
       VALUES ($1, $2, $3, 2, 'key-1', 'CONFIRMED')`,
      [holdRes.rows[0].id, eventId, userId]
    );

    await assert.rejects(
      () =>
        pool.query(
          `INSERT INTO bookings (hold_id, event_id, user_id, seat_count, idempotency_key, status)
           VALUES ($1, $2, $3, 2, 'key-2', 'CONFIRMED')`,
          [holdRes.rows[0].id, eventId, userId]
        ),
      (err) => {
        assertPgErrorCode(err, "23505");
        return true;
      }
    );
  });

  it("S6: rejects invalid hold seat_count <= 0 and invalid status values (CHECK 23514)", async () => {
    await assert.rejects(
      () =>
        pool.query(
          `INSERT INTO holds (event_id, user_id, seat_count, status, expires_at)
           VALUES ($1, $2, 0, 'ACTIVE', NOW() + INTERVAL '2 minutes')`,
          [eventId, userId]
        ),
      (err) => {
        assertPgErrorCode(err, "23514");
        return true;
      }
    );

    await assert.rejects(
      () =>
        pool.query(
          `INSERT INTO holds (event_id, user_id, seat_count, status, expires_at)
           VALUES ($1, $2, 1, 'BOGUS_STATE', NOW() + INTERVAL '2 minutes')`,
          [eventId, userId]
        ),
      (err) => {
        assertPgErrorCode(err, "23514");
        return true;
      }
    );
  });
});
