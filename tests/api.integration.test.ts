import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

process.env.SAVESLOT_USE_TEST_DB = "1";

import { Pool } from "pg";
import { resolveDatabaseUrl } from "../src/lib/env";
import { runMigrations } from "../scripts/migrate";
import { hashPassword, signSessionToken, verifySessionToken } from "../src/lib/auth";

const testDbUrl = resolveDatabaseUrl(true);
const pool = new Pool({ connectionString: testDbUrl, max: 5 });

/** Helper: create a user and return { id, email, token } */
async function createTestUser(name: string, email: string) {
  const passwordHash = await hashPassword("TestPass123!");
  const { rows } = await pool.query<{ id: string; email: string }>(
    `INSERT INTO users (full_name, email, password_hash)
     VALUES ($1, $2, $3)
     RETURNING id, email`,
    [name, email, passwordHash]
  );
  const user = rows[0];
  const token = await signSessionToken({
    userId: user.id,
    email: user.email,
    fullName: name,
  });
  return { id: user.id, email: user.email, token };
}

/** Helper: create an event and return its id */
async function createTestEvent(organizerId: string, name: string, capacity: number) {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO events (organizer_id, name, total_capacity, available_seats)
     VALUES ($1, $2, $3, $3)
     RETURNING id`,
    [organizerId, name, capacity]
  );
  return rows[0].id;
}

/** Helper: place a hold directly in the DB */
async function createTestHold(
  eventId: string,
  userId: string,
  seatCount: number,
  status = "ACTIVE"
) {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO holds (event_id, user_id, seat_count, status, expires_at)
     VALUES ($1, $2, $3, $4, NOW() + INTERVAL '2 minutes')
     RETURNING id`,
    [eventId, userId, seatCount, status]
  );
  // Deduct seats for ACTIVE holds
  if (status === "ACTIVE") {
    await pool.query(
      "UPDATE events SET available_seats = available_seats - $2 WHERE id = $1",
      [eventId, seatCount]
    );
  }
  return rows[0].id;
}

describe("API-Level Integration Tests", () => {
  before(async () => {
    const { rows } = await pool.query<{ current_database: string }>(
      "SELECT current_database()"
    );
    if (!rows[0].current_database.toLowerCase().includes("test")) {
      throw new Error("Refusing to run against non-test database.");
    }
    await runMigrations(testDbUrl);
  });

  beforeEach(async () => {
    await pool.query(
      "TRUNCATE bookings, holds, events, users RESTART IDENTITY CASCADE"
    );
  });

  after(async () => {
    await pool.end();
  });

  // ── Auth token verification ─────────────────────
  it("T1: signSessionToken produces a valid JWT that verifySessionToken decodes", async () => {
    const payload = { userId: "aaa-bbb", email: "test@t.com", fullName: "T" };
    const token = await signSessionToken(payload);
    assert.ok(typeof token === "string" && token.length > 50);

    const decoded = await verifySessionToken(token);
    assert.ok(decoded);
    assert.equal(decoded.userId, payload.userId);
    assert.equal(decoded.email, payload.email);
  });

  it("T2: verifySessionToken returns null for a garbage token", async () => {
    const result = await verifySessionToken("not.a.real.token");
    assert.equal(result, null);
  });

  // ── Validation & 400 ───────────────────────────
  it("T3: creating an event with empty name yields a ValidationError", async () => {
    const user = await createTestUser("Val User", "val@test.local");

    // Direct service-level check (since we don't have a running HTTP server in this test)
    const { createEvent } = await import("../src/services/event-service");
    await assert.rejects(
      () => createEvent({ organizerId: user.id, name: "  ", totalCapacity: 10 }),
      (err: Error) => err.message.includes("name")
    );
  });

  it("T4: creating an event with zero capacity yields a ValidationError", async () => {
    const user = await createTestUser("Cap User", "cap@test.local");
    const { createEvent } = await import("../src/services/event-service");
    await assert.rejects(
      () => createEvent({ organizerId: user.id, name: "Zero Show", totalCapacity: 0 }),
      (err: Error) => err.message.includes("capacity")
    );
  });

  // ── 403 Forbidden (G4 at service level) ─────────
  it("T5: confirmHold returns ForbiddenError when userId does not match hold owner", async () => {
    const alice = await createTestUser("Alice", "alice@api.test");
    const bob = await createTestUser("Bob", "bob@api.test");
    const eventId = await createTestEvent(alice.id, "Ownership Show", 10);
    const holdId = await createTestHold(eventId, alice.id, 2);

    const { confirmHold } = await import("../src/services/booking-service");
    await assert.rejects(
      () => confirmHold(bob.id, holdId, "bob-key"),
      (err: Error & { status?: number }) => {
        assert.equal(err.status, 403);
        return true;
      }
    );
  });

  it("T6: cancelHold returns ForbiddenError when userId does not match hold owner", async () => {
    const alice = await createTestUser("Alice2", "alice2@api.test");
    const bob = await createTestUser("Bob2", "bob2@api.test");
    const eventId = await createTestEvent(alice.id, "Cancel Ownership", 10);
    const holdId = await createTestHold(eventId, alice.id, 1);

    const { cancelHold } = await import("../src/services/booking-service");
    await assert.rejects(
      () => cancelHold(bob.id, holdId),
      (err: Error & { status?: number }) => {
        assert.equal(err.status, 403);
        return true;
      }
    );
  });

  it("T7: cancelBooking returns ForbiddenError when userId does not match booking owner", async () => {
    const alice = await createTestUser("Alice3", "alice3@api.test");
    const bob = await createTestUser("Bob3", "bob3@api.test");
    const eventId = await createTestEvent(alice.id, "Booking Ownership", 10);
    const holdId = await createTestHold(eventId, alice.id, 1);

    // Confirm hold as Alice
    const { confirmHold, cancelBooking } = await import(
      "../src/services/booking-service"
    );
    await pool.query("UPDATE holds SET status = 'ACTIVE' WHERE id = $1", [holdId]);
    const { booking } = await confirmHold(alice.id, holdId, "alice-key");

    await assert.rejects(
      () => cancelBooking(bob.id, booking.id),
      (err: Error & { status?: number }) => {
        assert.equal(err.status, 403);
        return true;
      }
    );
  });

  // ── 409 Conflict ────────────────────────────────
  it("T8: reusing an idempotency key on a different hold yields ConflictError (409)", async () => {
    const user = await createTestUser("IdemUser", "idem@api.test");
    const eventId = await createTestEvent(user.id, "Idem Event", 20);
    const h1 = await createTestHold(eventId, user.id, 1);
    const h2 = await createTestHold(eventId, user.id, 1);

    const { confirmHold } = await import("../src/services/booking-service");
    await confirmHold(user.id, h1, "shared-key");

    await assert.rejects(
      () => confirmHold(user.id, h2, "shared-key"),
      (err: Error & { status?: number }) => {
        assert.equal(err.status, 409);
        return true;
      }
    );
  });

  // ── 410 Gone ────────────────────────────────────
  it("T9: confirming an expired hold yields GoneError (410) with seats restored", async () => {
    const user = await createTestUser("GoneUser", "gone@api.test");
    const eventId = await createTestEvent(user.id, "Gone Event", 5);
    const holdId = await createTestHold(eventId, user.id, 3);

    // Expire the hold
    await pool.query(
      "UPDATE holds SET expires_at = NOW() - INTERVAL '5 seconds' WHERE id = $1",
      [holdId]
    );

    const { confirmHold } = await import("../src/services/booking-service");
    await assert.rejects(
      () => confirmHold(user.id, holdId, "gone-key"),
      (err: Error & { status?: number }) => {
        assert.equal(err.status, 410);
        return true;
      }
    );

    // Verify seats were restored
    const { rows } = await pool.query<{ available_seats: number }>(
      "SELECT available_seats FROM events WHERE id = $1",
      [eventId]
    );
    assert.equal(rows[0].available_seats, 5);
  });

  // ── 404 Not Found ──────────────────────────────
  it("T10: confirming a non-existent hold yields NotFoundError (404)", async () => {
    const user = await createTestUser("NF User", "nf@api.test");

    const { confirmHold } = await import("../src/services/booking-service");
    await assert.rejects(
      () =>
        confirmHold(
          user.id,
          crypto.randomUUID(),
          "nf-key"
        ),
      (err: Error & { status?: number }) => {
        assert.equal(err.status, 404);
        return true;
      }
    );
  });

  // ── Password hashing ───────────────────────────
  it("T11: hashPassword and verifyPassword round-trip correctly", async () => {
    const { verifyPassword } = await import("../src/lib/auth");
    const hash = await hashPassword("MySecret99!");
    assert.ok(await verifyPassword("MySecret99!", hash));
    assert.ok(!(await verifyPassword("WrongPass", hash)));
  });

  // ── placeSeatHold validation ────────────────────
  it("T12: placeSeatHold rejects seatCount of 0 or negative", async () => {
    const user = await createTestUser("SeatVal", "seatval@api.test");
    const eventId = await createTestEvent(user.id, "Seat Validation", 10);

    const { placeSeatHold } = await import("../src/services/booking-service");
    await assert.rejects(
      () => placeSeatHold(user.id, eventId, 0),
      (err: Error & { status?: number }) => {
        assert.equal(err.status, 400);
        return true;
      }
    );
    await assert.rejects(
      () => placeSeatHold(user.id, eventId, -1),
      (err: Error & { status?: number }) => {
        assert.equal(err.status, 400);
        return true;
      }
    );
  });

  // ── Multi-user concurrent signups & logins ──────
  it("T13: 10 concurrent users signing up simultaneously with unique emails all succeed", async () => {
    const passwordHash = await hashPassword("SafeSecret123!");

    const results = await Promise.all(
      Array.from({ length: 10 }, async (_, i) => {
        const email = `concurrent_signup_${i}_${Date.now()}@test.api`;
        const res = await pool.query<{ id: string; email: string }>(
          `INSERT INTO users (full_name, email, password_hash, role)
           VALUES ($1, $2, $3, 'USER')
           RETURNING id, email`,
          [`Concurrent User ${i}`, email, passwordHash]
        );
        return res.rows[0];
      })
    );

    assert.equal(results.length, 10);
    const uniqueIds = new Set(results.map((r) => r.id));
    assert.equal(uniqueIds.size, 10, "All 10 users must have unique IDs");
  });

  it("T14: 10 concurrent logins simultaneously issuing and verifying tokens maintain strict identity isolation", async () => {
    const users = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        createTestUser(`Concurrent Login ${i}`, `concurrent_login_${i}_${Date.now()}@api.test`)
      )
    );

    const verifiedSessions = await Promise.all(
      users.map((u) => verifySessionToken(u.token))
    );

    for (let i = 0; i < 10; i++) {
      assert.ok(verifiedSessions[i]);
      assert.equal(verifiedSessions[i]?.userId, users[i].id);
      assert.equal(verifiedSessions[i]?.email, users[i].email);
    }
  });
});
