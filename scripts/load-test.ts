process.env.SAVESLOT_USE_TEST_DB = "1";

import { Pool } from "pg";
import { resolveDatabaseUrl } from "../src/lib/env";
import { createEvent } from "../src/services/event-service";
import { placeSeatHold, confirmHold } from "../src/services/booking-service";

async function runLoadTest() {
  console.log("=== SaveSlot Concurrency & Stress Load Test ===");
  const dbUrl = resolveDatabaseUrl(true);
  const pool = new Pool({ connectionString: dbUrl, max: 20 });

  try {
    // 1. Setup Organizer & Event
    const organizerRes = await pool.query<{ id: string }>(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Load Organizer', 'organizer.load@test.local', 'hash', 'ADMIN')
       ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name
       RETURNING id`
    );
    const organizerId = organizerRes.rows[0].id;

    const TOTAL_CAPACITY = 20;
    const CONCURRENT_USERS = 100;

    const event = await createEvent({
      organizerId,
      name: "High-Concurrency Flash Ticket Drop",
      totalCapacity: TOTAL_CAPACITY,
    });

    console.log(
      `Created event: "${event.name}" (Capacity: ${TOTAL_CAPACITY} seats)`
    );
    console.log(
      `Simulating ${CONCURRENT_USERS} simultaneous users racing for ${TOTAL_CAPACITY} seats...`
    );

    // 2. Create 100 distinct users
    const userIds = await Promise.all(
      Array.from({ length: CONCURRENT_USERS }, async (_, i) => {
        const res = await pool.query<{ id: string }>(
          `INSERT INTO users (full_name, email, password_hash, role)
           VALUES ($1, $2, 'hash', 'USER')
           RETURNING id`,
          [`Load User ${i}`, `load_user_${i}_${Date.now()}@test.local`]
        );
        return res.rows[0].id;
      })
    );

    // 3. Blast phase 1: 100 parallel hold requests
    const startTime = performance.now();
    const holdLatencies: number[] = [];

    const holdPromises = userIds.map(async (uid) => {
      const t0 = performance.now();
      try {
        const hold = await placeSeatHold(uid, event.id, 1);
        const t1 = performance.now();
        holdLatencies.push(t1 - t0);
        return { success: true, hold, uid };
      } catch (err: unknown) {
        const t1 = performance.now();
        holdLatencies.push(t1 - t0);
        return { success: false, error: err, uid };
      }
    });

    const holdResults = await Promise.all(holdPromises);
    const holdDurationMs = performance.now() - startTime;

    const successfulHolds = holdResults.filter((r) => r.success && r.hold);
    const failedHolds = holdResults.filter((r) => !r.success);

    // Calculate percentiles
    holdLatencies.sort((a, b) => a - b);
    const avgLatency =
      holdLatencies.reduce((a, b) => a + b, 0) / holdLatencies.length;
    const p50 = holdLatencies[Math.floor(holdLatencies.length * 0.5)];
    const p95 = holdLatencies[Math.floor(holdLatencies.length * 0.95)];
    const p99 = holdLatencies[Math.floor(holdLatencies.length * 0.99)];

    console.log("\n--- Hold Phase Performance Metrics ---");
    console.log(`Total Requests:      ${CONCURRENT_USERS}`);
    console.log(`Successful Holds:    ${successfulHolds.length} (Seats allocated)`);
    console.log(`Rejected (409):      ${failedHolds.length} (Oversell prevented)`);
    console.log(`Total Wall Clock:    ${holdDurationMs.toFixed(2)} ms`);
    console.log(
      `Throughput:          ${((CONCURRENT_USERS / holdDurationMs) * 1000).toFixed(1)} req/sec`
    );
    console.log(`Avg Latency:         ${avgLatency.toFixed(2)} ms`);
    console.log(`p50 Latency:         ${p50.toFixed(2)} ms`);
    console.log(`p95 Latency:         ${p95.toFixed(2)} ms`);
    console.log(`p99 Latency:         ${p99.toFixed(2)} ms`);

    // Invariant check: Exactly TOTAL_CAPACITY holds must succeed
    if (successfulHolds.length !== TOTAL_CAPACITY) {
      throw new Error(
        `Oversell/Undersell detected! Expected ${TOTAL_CAPACITY} holds, got ${successfulHolds.length}`
      );
    }

    // 4. Blast phase 2: Concurrent booking confirmations with duplicate retries
    console.log(
      `\nSimulating concurrent confirmation + duplicate retries for ${successfulHolds.length} winners...`
    );
    const confirmStart = performance.now();
    const confirmPromises = successfulHolds.flatMap((winner) => {
      const key = `load-key-${winner.uid}`;
      // Fire 3 simultaneous retries per winning user with same key
      return [
        confirmHold(winner.uid, winner.hold!.id, key),
        confirmHold(winner.uid, winner.hold!.id, key),
        confirmHold(winner.uid, winner.hold!.id, key),
      ];
    });

    const confirmResults = await Promise.all(confirmPromises);
    const confirmDurationMs = performance.now() - confirmStart;

    console.log("\n--- Confirm Phase Performance Metrics ---");
    console.log(`Total Confirm RPCs:  ${confirmPromises.length}`);
    console.log(`Unique Bookings:     ${new Set(confirmResults.map((r) => r.booking.id)).size}`);
    console.log(`Wall Clock Time:     ${confirmDurationMs.toFixed(2)} ms`);

    // 5. Audit Phase: Verify G5 Invariant in PostgreSQL
    const { rows: ledgerRows } = await pool.query<{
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
      [event.id]
    );

    const l = ledgerRows[0];
    const sum = l.available_seats + l.active_holds + l.confirmed_bookings;
    console.log("\n--- Final G5 Ledger Audit Verification ---");
    console.log(`Total Capacity:      ${l.total_capacity}`);
    console.log(`Available Seats:     ${l.available_seats}`);
    console.log(`Active Holds:        ${l.active_holds}`);
    console.log(`Confirmed Bookings:  ${l.confirmed_bookings}`);
    console.log(`Sum (A + H + C):     ${sum}`);
    console.log(
      `G5 Status:           ${sum === l.total_capacity ? "✔ 100% RECONCILED & BALANCED" : "✖ MISMATCH DETECTED"}`
    );

    if (sum !== l.total_capacity) {
      throw new Error("G5 Invariant violation under concurrent load!");
    }

    console.log("\nLoad test completed successfully. Zero oversells, zero invariant drifts.");
  } finally {
    await pool.end();
  }
}

runLoadTest().catch((err) => {
  console.error("Load test failed:", err);
  process.exit(1);
});
