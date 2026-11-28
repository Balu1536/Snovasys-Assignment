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

  it("G0-multi: 10 distinct users logging in concurrently all receive isolated, valid sessions", async () => {
    const { signSessionToken, verifySessionToken } = await import("../src/lib/auth");

    const userPromises = Array.from({ length: 10 }, async (_, i) => {
      const email = `multi_user_${i}_${Date.now()}@test.local`;
      const res = await pool.query<{ id: string; email: string }>(
        `INSERT INTO users (full_name, email, password_hash, role)
         VALUES ($1, $2, 'hash', 'USER')
         RETURNING id, email`,
        [`Multi User ${i}`, email]
      );
      return res.rows[0];
    });

    const createdUsers = await Promise.all(userPromises);
    assert.equal(createdUsers.length, 10);

    // Concurrently issue JWT session tokens
    const tokens = await Promise.all(
      createdUsers.map((u) =>
        signSessionToken({
          userId: u.id,
          email: u.email,
          fullName: `Multi User`,
          role: "USER",
        })
      )
    );

    // Concurrently verify all tokens
    const decodedSessions = await Promise.all(
      tokens.map((t) => verifySessionToken(t))
    );

    for (let i = 0; i < 10; i++) {
      assert.ok(decodedSessions[i], `Session ${i} must decode`);
      assert.equal(decodedSessions[i]?.userId, createdUsers[i].id);
      assert.equal(decodedSessions[i]?.email, createdUsers[i].email);
    }
  });

  it("G1-multi: 20 distinct users concurrently race for 5 seats: exactly 5 distinct users win", async () => {
    // Create 20 distinct users
    const users = await Promise.all(
      Array.from({ length: 20 }, async (_, i) => {
        const res = await pool.query<{ id: string }>(
          `INSERT INTO users (full_name, email, password_hash, role)
           VALUES ($1, $2, 'hash', 'USER')
           RETURNING id`,
          [`Attendee ${i}`, `attendee_${i}_${Date.now()}@test.local`]
        );
        return res.rows[0].id;
      })
    );

    const event = await createEvent({
      organizerId: userA,
      name: "20-User Mega Rush",
      totalCapacity: 5,
    });

    // 20 distinct users fire simultaneously
    const results = await Promise.allSettled(
      users.map((uid) => placeSeatHold(uid, event.id, 1))
    );

    const fulfilled = results.filter(
      (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof placeSeatHold>>> =>
        r.status === "fulfilled"
    );
    const rejected = results.filter((r) => r.status === "rejected");

    assert.equal(fulfilled.length, 5, "Exactly 5 distinct users should win a seat");
    assert.equal(rejected.length, 15, "Remaining 15 distinct users must be rejected");

    // Assert that the 5 winning holds belong to 5 distinct user IDs
    const winningUserIds = new Set(fulfilled.map((r) => r.value.user_id));
    assert.equal(winningUserIds.size, 5, "All 5 holds must belong to different users");

    const ledger = await assertBooksReconcile(event.id, 5);
    assert.equal(ledger.available_seats, 0);
    assert.equal(ledger.active_holds, 5);
  });

  it("G2-multi: concurrent hold requests across multiple users trigger atomic lazy expiry without race", async () => {
    // 3 users place holds
    const user1 = (await pool.query<{ id: string }>(`INSERT INTO users (full_name, email, password_hash) VALUES ('U1','u1_${Date.now()}@t.com','h') RETURNING id`)).rows[0].id;
    const user2 = (await pool.query<{ id: string }>(`INSERT INTO users (full_name, email, password_hash) VALUES ('U2','u2_${Date.now()}@t.com','h') RETURNING id`)).rows[0].id;
    const user3 = (await pool.query<{ id: string }>(`INSERT INTO users (full_name, email, password_hash) VALUES ('U3','u3_${Date.now()}@t.com','h') RETURNING id`)).rows[0].id;

    const event = await createEvent({
      organizerId: userA,
      name: "TTL Multi Contest",
      totalCapacity: 3,
    });

    const h1 = await placeSeatHold(user1, event.id, 1);
    const h2 = await placeSeatHold(user2, event.id, 1);
    const h3 = await placeSeatHold(user3, event.id, 1);

    // Expire all 3 holds
    await pool.query(
      "UPDATE holds SET expires_at = NOW() - INTERVAL '2 seconds' WHERE id IN ($1, $2, $3)",
      [h1.id, h2.id, h3.id]
    );

    // 8 new distinct users concurrently attempt to hold seats
    const newUsers = await Promise.all(
      Array.from({ length: 8 }, async (_, i) => {
        const res = await pool.query<{ id: string }>(
          `INSERT INTO users (full_name, email, password_hash)
           VALUES ($1, $2, 'h') RETURNING id`,
          [`New User ${i}`, `new_${i}_${Date.now()}@t.com`]
        );
        return res.rows[0].id;
      })
    );

    const raceResults = await Promise.allSettled(
      newUsers.map((uid) => placeSeatHold(uid, event.id, 1))
    );

    const won = raceResults.filter((r) => r.status === "fulfilled");
    const lost = raceResults.filter((r) => r.status === "rejected");

    assert.equal(won.length, 3, "Exactly 3 new users should acquire the reclaimed seats");
    assert.equal(lost.length, 5, "Remaining 5 users must fail");

    const ledger = await assertBooksReconcile(event.id, 3);
    assert.equal(ledger.available_seats, 0);
    assert.equal(ledger.active_holds, 3);
  });

  it("G3-multi: 4 distinct users concurrently confirming with duplicate retries yield 4 distinct bookings", async () => {
    const users = await Promise.all(
      Array.from({ length: 4 }, async (_, i) => {
        const res = await pool.query<{ id: string }>(
          `INSERT INTO users (full_name, email, password_hash) VALUES ($1, $2, 'h') RETURNING id`,
          [`Confirmer ${i}`, `conf_${i}_${Date.now()}@t.com`]
        );
        return res.rows[0].id;
      })
    );

    const event = await createEvent({
      organizerId: userA,
      name: "Parallel Confirmations",
      totalCapacity: 10,
    });

    const holds = await Promise.all(
      users.map((uid) => placeSeatHold(uid, event.id, 2))
    );

    // Each user fires 3 concurrent confirm requests with their own distinct key (12 requests total)
    const allConfirmRequests: Promise<{ booking: { id: string; user_id: string } }>[] = [];
    holds.forEach((hold, idx) => {
      const key = `idem-key-for-user-${idx}`;
      for (let retry = 0; retry < 3; retry++) {
        allConfirmRequests.push(confirmHold(users[idx], hold.id, key));
      }
    });

    const results = await Promise.all(allConfirmRequests);
    assert.equal(results.length, 12);

    // Verify all bookings in DB
    const { rows: dbBookings } = await pool.query<{ id: string; user_id: string }>(
      "SELECT id, user_id FROM bookings WHERE event_id = $1 AND status = 'CONFIRMED'",
      [event.id]
    );

    assert.equal(dbBookings.length, 4, "Must have exactly 4 confirmed bookings in DB");
    const bookingUserIds = new Set(dbBookings.map((b) => b.user_id));
    assert.equal(bookingUserIds.size, 4, "Bookings must map to the 4 distinct users");

    const ledger = await assertBooksReconcile(event.id, 10);
    assert.equal(ledger.available_seats, 2);
    assert.equal(ledger.confirmed_bookings, 8);
  });

  it("G4-multi: 10 distinct unauthorized users concurrently attacking a victim's hold are all rejected with 403", async () => {
    const victim = (await pool.query<{ id: string }>(`INSERT INTO users (full_name, email, password_hash) VALUES ('Victim','victim_${Date.now()}@t.com','h') RETURNING id`)).rows[0].id;

    const attackers = await Promise.all(
      Array.from({ length: 10 }, async (_, i) => {
        const res = await pool.query<{ id: string }>(
          `INSERT INTO users (full_name, email, password_hash) VALUES ($1, $2, 'h') RETURNING id`,
          [`Attacker ${i}`, `atk_${i}_${Date.now()}@t.com`]
        );
        return res.rows[0].id;
      })
    );

    const event = await createEvent({
      organizerId: userA,
      name: "Security Isolation Event",
      totalCapacity: 10,
    });

    const victimHold = await placeSeatHold(victim, event.id, 2);

    // 10 attackers concurrently attempt to cancel victim's hold
    const cancelAttacks = await Promise.allSettled(
      attackers.map((atkId) => cancelHold(atkId, victimHold.id))
    );

    for (const r of cancelAttacks) {
      assert.equal(r.status, "rejected");
      assert.ok((r as PromiseRejectedResult).reason instanceof ForbiddenError);
    }

    // 10 attackers concurrently attempt to confirm victim's hold
    const confirmAttacks = await Promise.allSettled(
      attackers.map((atkId, i) =>
        confirmHold(atkId, victimHold.id, `steal-key-${i}`)
      )
    );

    for (const r of confirmAttacks) {
      assert.equal(r.status, "rejected");
      assert.ok((r as PromiseRejectedResult).reason instanceof ForbiddenError);
    }

    // Victim's hold is completely intact
    const holdCheck = await pool.query<{ status: string; seat_count: number }>(
      "SELECT status, seat_count FROM holds WHERE id = $1",
      [victimHold.id]
    );
    assert.equal(holdCheck.rows[0].status, "ACTIVE");
    assert.equal(holdCheck.rows[0].seat_count, 2);

    await assertBooksReconcile(event.id, 10);
  });
});
