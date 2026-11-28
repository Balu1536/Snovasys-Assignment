import path from "node:path";
import bcrypt from "bcryptjs";
import { Pool } from "pg";
import { resolveDatabaseUrl } from "../src/lib/env";

interface SeedEvent {
  name: string;
  category: string;
  eventDateOffsetDays: number;
  venue: string;
  totalCapacity: number;
  availableSeats: number;
}

const SEED_EVENTS: SeedEvent[] = [
  {
    name: "Neon Nights Indie Concert",
    category: "Concert",
    eventDateOffsetDays: 7,
    venue: "Indiranagar Amphitheater, Bengaluru",
    totalCapacity: 50,
    availableSeats: 44,
  },
  {
    name: "PostgreSQL Concurrency Deep-Dive",
    category: "Workshop",
    eventDateOffsetDays: 10,
    venue: "Snovasys Innovation Lab, Hall B",
    totalCapacity: 30,
    availableSeats: 3, // <= 10% triggers Amber Low Stock pill
  },
  {
    name: "Express Intercity Sleeper Coach",
    category: "Bus",
    eventDateOffsetDays: 3,
    venue: "MG Road Terminal -> Hyderabad",
    totalCapacity: 40,
    availableSeats: 28,
  },
  {
    name: "Frontend Systems Summit",
    category: "Conference",
    eventDateOffsetDays: 14,
    venue: "Convention Center, Main Stage",
    totalCapacity: 25,
    availableSeats: 0, // Sold Out pill
  },
];

async function seed(): Promise<void> {
  const pool = new Pool({ connectionString: resolveDatabaseUrl(false), max: 2 });

  try {
    const passwordHash = await bcrypt.hash("DemoPass123!", 10);

    const demoUsers = [
      { fullName: "Alice Admin", email: "alice@saveslot.dev", role: "ADMIN" },
      { fullName: "Bob Customer", email: "bob@saveslot.dev", role: "USER" },
      { fullName: "Maya Organizer", email: "organizer@saveslot.dev", role: "ADMIN" },
    ];

    let organizerId = "";
    let bobId = "";

    for (const u of demoUsers) {
      const { rows } = await pool.query<{ id: string; email: string }>(
        `INSERT INTO users (full_name, email, password_hash, role)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (email) DO UPDATE
           SET full_name = EXCLUDED.full_name,
               role = EXCLUDED.role
         RETURNING id, email`,
        [u.fullName, u.email, passwordHash, u.role]
      );
      if (u.email === "organizer@saveslot.dev") organizerId = rows[0].id;
      if (u.email === "bob@saveslot.dev") bobId = rows[0].id;
    }

    for (const ev of SEED_EVENTS) {
      const existing = await pool.query<{ id: string }>(
        "SELECT id FROM events WHERE name = $1 LIMIT 1",
        [ev.name]
      );
      if (existing.rowCount && existing.rowCount > 0) continue;

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        // Insert with full capacity, then create a confirmed demo booking for the difference
        // so G5 invariant (total_capacity = available_seats + active_holds + confirmed_bookings) holds.
        const { rows: evRows } = await client.query<{ id: string }>(
          `INSERT INTO events (organizer_id, name, category, event_date, venue, total_capacity, available_seats)
           VALUES ($1, $2, $3, NOW() + ($4 || ' days')::INTERVAL, $5, $6, $7)
           RETURNING id`,
          [
            organizerId,
            ev.name,
            ev.category,
            String(ev.eventDateOffsetDays),
            ev.venue,
            ev.totalCapacity,
            ev.availableSeats,
          ]
        );
        const eventId = evRows[0].id;
        const bookedSeats = ev.totalCapacity - ev.availableSeats;

        if (bookedSeats > 0) {
          const { rows: holdRows } = await client.query<{ id: string }>(
            `INSERT INTO holds (event_id, user_id, seat_count, status, expires_at)
             VALUES ($1, $2, $3, 'CONFIRMED', NOW() + INTERVAL '2 minutes')
             RETURNING id`,
            [eventId, bobId, bookedSeats]
          );
          await client.query(
            `INSERT INTO bookings (hold_id, event_id, user_id, seat_count, idempotency_key, status)
             VALUES ($1, $2, $3, $4, $5, 'CONFIRMED')`,
            [holdRows[0].id, eventId, bobId, bookedSeats, `seed-${eventId}`]
          );
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }

    console.log("Seed completed successfully.");
    console.log("Demo accounts (password: DemoPass123!):");
    console.log("  - alice@saveslot.dev");
    console.log("  - bob@saveslot.dev");
    console.log("  - organizer@saveslot.dev");
  } finally {
    await pool.end();
  }
}

const isCliEntry =
  typeof process !== "undefined" &&
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith(path.join("scripts", "seed.ts"));

if (isCliEntry) {
  seed().catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  });
}
