import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

process.env.SAVESLOT_USE_TEST_DB = "1";

import { pool } from "../src/lib/db";
import { resolveDatabaseUrl } from "../src/lib/env";
import { ConflictError, ForbiddenError, GoneError } from "../src/lib/errors";
import { runMigrations } from "../scripts/migrate";
import { createEvent } from "../src/services/event-service";
import {
  cancelBooking,
  cancelHold,
  confirmHold,
  placeSeatHold,
  reclaimExpiredHolds,
} from "../src/services/booking-service";

async function assertBooksReconcile(eventId: string, expectedCapacity: number) {
  const { rows } = await pool.query<{
    total_capacity: number;
    available_seats: number;
    active_holds: number;
    confirmed_bookings: number;
  }>(
    `SELECT e.total_capacity,
            e.available_seats,
            COALESCE((SELECT SUM(h.seat_count)::int FROM holds h WHERE h.event_id = e.id AND h.status = 'ACTIVE'), 0) AS active_holds,
            COALESCE((SELECT SUM(b.seat_count)::int FROM bookings b WHERE b.event_id = e.id AND b.status = 'CONFIRMED'), 0) AS confirmed_bookings
     FROM events e
     WHERE e.id = $1`,
    [eventId]
  );

  const row = rows[0];
  assert.ok(row, "Event should exist during reconciliation check");
  assert.equal(row.total_capacity, expectedCapacity);
  assert.equal(
    row.available_seats + row.active_holds + row.confirmed_bookings,
    row.total_capacity,
    `Ledger mismatch: available=${row.available_seats}, active_holds=${row.active_holds}, confirmed=${row.confirmed_bookings}, capacity=${row.total_capacity}`
  );
  return row;
}

describe("Core Booking Engine Gates (G1-G5)", () => {
  let userA: string;
  let userB: string;

  before(async () => {
    const { rows } = await pool.query<{ current_database: string }>(
      "SELECT current_database()"
    );
    const dbName = rows[0]?.current_database ?? "";
    if (!dbName.toLowerCase().includes("test")) {
      throw new Error(
        `Refusing to run concurrency tests against non-test database: "${dbName}".`
      );
    }
    await runMigrations(resolveDatabaseUrl(true));
  });

  beforeEach(async () => {
    await pool.query(
      "TRUNCATE bookings, holds, events, users RESTART IDENTITY CASCADE"
    );
    const a = await pool.query<{ id: string }>(
      `INSERT INTO users (full_name, email, password_hash)
       VALUES ('Alice', 'alice@test.local', 'h')
       RETURNING id`
    );
    const b = await pool.query<{ id: string }>(
      `INSERT INTO users (full_name, email, password_hash)
       VALUES ('Bob', 'bob@test.local', 'h')
       RETURNING id`
    );
    userA = a.rows[0].id;
    userB = b.rows[0].id;
  });

  after(async () => {
    await pool.end();
  });

  it("G1: blocks oversells when 30 parallel requests race for 5 seats", async () => {
    const event = await createEvent({
      organizerId: userA,
      name: "Flash Sale Concert",
      totalCapacity: 5,
    });

    const results = await Promise.allSettled(
      Array.from({ length: 30 }, (_, i) =>
        placeSeatHold(i % 2 === 0 ? userA : userB, event.id, 1)
      )
    );

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    assert.equal(fulfilled.length, 5);
    assert.equal(rejected.length, 25);

    const ledger = await assertBooksReconcile(event.id, 5);
    assert.equal(ledger.available_seats, 0);
    assert.equal(ledger.active_holds, 5);
  });

  it("G1b: prevents oversell on multi-seat parallel hold requests", async () => {
    const event = await createEvent({
      organizerId: userA,
      name: "Workshop Seats",
      totalCapacity: 5,
    });

    // 10 parallel requests each asking for 2 seats -> at most 2 can succeed (4 seats), 1 left
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) =>
        placeSeatHold(i % 2 === 0 ? userA : userB, event.id, 2)
      )
    );

    assert.equal(results.filter((r) => r.status === "fulfilled").length, 2);
    assert.equal(results.filter((r) => r.status === "rejected").length, 8);

    const ledger = await assertBooksReconcile(event.id, 5);
    assert.equal(ledger.available_seats, 1);
    assert.equal(ledger.active_holds, 4);
  });

  it("G2: reclaims expired holds lazily and restores available_seats", async () => {
    const event = await createEvent({
      organizerId: userA,
      name: "TTL Test",
      totalCapacity: 10,
    });

    const hold = await placeSeatHold(userA, event.id, 4);
    await pool.query(
      "UPDATE holds SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1",
      [hold.id]
    );

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const count = await reclaimExpiredHolds(client, event.id);
      await client.query("COMMIT");
      assert.equal(count, 1);
    } finally {
      client.release();
    }

    const holdRow = await pool.query<{ status: string }>(
      "SELECT status FROM holds WHERE id = $1",
      [hold.id]
    );
    assert.equal(holdRow.rows[0].status, "EXPIRED");

    const ledger = await assertBooksReconcile(event.id, 10);
    assert.equal(ledger.available_seats, 10);
    assert.equal(ledger.active_holds, 0);
  });

  it("G2b: confirmHold on expired hold persists EXPIRED + seat restoration before throwing GoneError (410)", async () => {
    const event = await createEvent({
      organizerId: userA,
      name: "Late Confirm",
      totalCapacity: 6,
    });

    const hold = await placeSeatHold(userA, event.id, 3);
    await pool.query(
      "UPDATE holds SET expires_at = NOW() - INTERVAL '2 seconds' WHERE id = $1",
      [hold.id]
    );

    await assert.rejects(
      () => confirmHold(userA, hold.id, "late-confirm-key"),
      (err) => err instanceof GoneError
    );

    const holdRow = await pool.query<{ status: string }>(
      "SELECT status FROM holds WHERE id = $1",
      [hold.id]
    );
    assert.equal(holdRow.rows[0].status, "EXPIRED");

    const ledger = await assertBooksReconcile(event.id, 6);
    assert.equal(ledger.available_seats, 6);
    assert.equal(ledger.active_holds, 0);
  });

  it("G3: 10 concurrent confirmHold calls with the same idempotency key yield exactly 1 booking", async () => {
    const event = await createEvent({
      organizerId: userA,
      name: "Idempotent Confirm",
      totalCapacity: 10,
    });

    const hold = await placeSeatHold(userA, event.id, 2);

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        confirmHold(userA, hold.id, "same-uuid-key")
      )
    );

    const bookingIds = new Set(results.map((r) => r.booking.id));
    assert.equal(bookingIds.size, 1);
    assert.equal(results.filter((r) => r.created).length, 1);
    assert.equal(results.filter((r) => !r.created).length, 9);

    const countRes = await pool.query<{ cnt: number }>(
      "SELECT COUNT(*)::int AS cnt FROM bookings WHERE hold_id = $1",
      [hold.id]
    );
    assert.equal(countRes.rows[0].cnt, 1);

    const ledger = await assertBooksReconcile(event.id, 10);
    assert.equal(ledger.available_seats, 8);
    assert.equal(ledger.confirmed_bookings, 2);
  });

  it("G3b: rejects reusing the same idempotency key for a different hold", async () => {
    const event = await createEvent({
      organizerId: userA,
      name: "Key Reuse Guard",
      totalCapacity: 10,
    });

    const hold1 = await placeSeatHold(userA, event.id, 1);
    const hold2 = await placeSeatHold(userA, event.id, 1);

    await confirmHold(userA, hold1.id, "shared-key");

    await assert.rejects(
      () => confirmHold(userA, hold2.id, "shared-key"),
      (err) => err instanceof ConflictError
    );
  });

  it("G4: enforces ownership server-side for confirmHold, cancelHold, and cancelBooking", async () => {
    const event = await createEvent({
      organizerId: userA,
      name: "Ownership Event",
      totalCapacity: 10,
    });

    const holdA = await placeSeatHold(userA, event.id, 2);

    await assert.rejects(
      () => confirmHold(userB, holdA.id, "bob-steal-key"),
      (err) => err instanceof ForbiddenError
    );

    await assert.rejects(
      () => cancelHold(userB, holdA.id),
      (err) => err instanceof ForbiddenError
    );

    const { booking } = await confirmHold(userA, holdA.id, "alice-key");

    await assert.rejects(
      () => cancelBooking(userB, booking.id),
      (err) => err instanceof ForbiddenError
    );

    const ledger = await assertBooksReconcile(event.id, 10);
    assert.equal(ledger.confirmed_bookings, 2);
  });

  it("G5: books reconcile across holds, expirations, confirmations, hold cancels, and booking cancels", async () => {
    const event = await createEvent({
      organizerId: userA,
      name: "Full Lifecycle Event",
      totalCapacity: 20,
    });
    await assertBooksReconcile(event.id, 20);

    // 1. Place 3 holds (5 + 4 + 3 = 12 held, 8 available)
    const h1 = await placeSeatHold(userA, event.id, 5);
    const h2 = await placeSeatHold(userB, event.id, 4);
    const h3 = await placeSeatHold(userA, event.id, 3);
    await assertBooksReconcile(event.id, 20);

    // 2. Expire h1 (5 restored -> 13 available)
    await pool.query(
      "UPDATE holds SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1",
      [h1.id]
    );
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await reclaimExpiredHolds(client, event.id);
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    await assertBooksReconcile(event.id, 20);

    // 3. Cancel h2 (4 restored -> 17 available), guard against double-cancel
    await cancelHold(userB, h2.id);
    await assert.rejects(
      () => cancelHold(userB, h2.id),
      (err) => err instanceof ConflictError
    );
    await assertBooksReconcile(event.id, 20);

    // 4. Confirm h3 (3 confirmed, 17 available)
    const { booking } = await confirmHold(userA, h3.id, "h3-confirm");
    await assertBooksReconcile(event.id, 20);

    // 5. Cancel booking (3 restored -> 20 available), guard against double-cancel
    await cancelBooking(userA, booking.id);
    await assert.rejects(
      () => cancelBooking(userA, booking.id),
      (err) => err instanceof ConflictError
    );
    const finalLedger = await assertBooksReconcile(event.id, 20);
    assert.equal(finalLedger.available_seats, 20);
    assert.equal(finalLedger.active_holds, 0);
    assert.equal(finalLedger.confirmed_bookings, 0);
  });
});
