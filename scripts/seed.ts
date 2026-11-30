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
  {
    name: "A.R. Rahman Live Symphonic Experience",
    category: "Concert",
    eventDateOffsetDays: 12,
    venue: "Palace Grounds, Bengaluru",
    totalCapacity: 100,
    availableSeats: 85,
  },
  {
    name: "Acoustic Sunset Rooftop Jam",
    category: "Concert",
    eventDateOffsetDays: 5,
    venue: "Skydeck Lounge, Indiranagar",
    totalCapacity: 20,
    availableSeats: 1, // 1 seat left - urgent low stock
  },
  {
    name: "Distributed Systems & Raft Consensus Masterclass",
    category: "Workshop",
    eventDateOffsetDays: 8,
    venue: "Snovasys Virtual Auditorium (Live)",
    totalCapacity: 25,
    availableSeats: 25, // Brand new event: full capacity available
  },
  {
    name: "Bangalore to Goa Overnight AC Sleeper",
    category: "Bus",
    eventDateOffsetDays: 4,
    venue: "Majestic Terminal 3 -> Panaji Kadamba",
    totalCapacity: 36,
    availableSeats: 4, // 4 seats left - weekend rush
  },
  {
    name: "NextGen AI & LLM Engineering Summit",
    category: "Conference",
    eventDateOffsetDays: 16,
    venue: "NIMHANS Convention Center, Bengaluru",
    totalCapacity: 80,
    availableSeats: 65,
  },
  {
    name: "IPL 2026 Season Opener — Pavilion VIP Box",
    category: "Sports",
    eventDateOffsetDays: 20,
    venue: "M. Chinnaswamy Stadium, Bangalore",
    totalCapacity: 20,
    availableSeats: 0, // Sold out VIP box
  },
  {
    name: "IMAX 70mm Midnight Screening: Interstellar",
    category: "Screening",
    eventDateOffsetDays: 2,
    venue: "PVR Forum Koramangala IMAX",
    totalCapacity: 45,
    availableSeats: 2, // 2 seats left - high rush
  },
];

async function seed(): Promise<void> {
  const pool = new Pool({ connectionString: resolveDatabaseUrl(false), max: 2 });

  try {
    const passwordHash = await bcrypt.hash("DemoPass123!", 10);

    const demoUsers = [
      {
        fullName: "Priya Sharma",
        email: "priya.sharma@example.in",
        role: "ADMIN",
        avatarUrl: "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=150&auto=format&fit=crop&q=80",
      },
      {
        fullName: "Arjun Mehta",
        email: "arjun.mehta@example.in",
        role: "USER",
        avatarUrl: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80",
      },
      { fullName: "Alice Admin", email: "alice@saveslot.dev", role: "ADMIN", avatarUrl: null },
      { fullName: "Bob Customer", email: "bob@saveslot.dev", role: "USER", avatarUrl: null },
      { fullName: "Maya Organizer", email: "organizer@saveslot.dev", role: "ADMIN", avatarUrl: null },
    ];

    let organizerId = "";
    let bobId = "";

    for (const u of demoUsers) {
      const { rows } = await pool.query<{ id: string; email: string }>(
        `INSERT INTO users (full_name, email, password_hash, role, avatar_url)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (email) DO UPDATE
           SET full_name = EXCLUDED.full_name,
               role = EXCLUDED.role,
               avatar_url = COALESCE(EXCLUDED.avatar_url, users.avatar_url)
         RETURNING id, email`,
        [u.fullName, u.email, passwordHash, u.role, u.avatarUrl]
      );
      if (u.email === "priya.sharma@example.in" || (u.email === "organizer@saveslot.dev" && !organizerId)) {
        organizerId = rows[0].id;
      }
      if (u.email === "bob@saveslot.dev" || u.email === "arjun.mehta@example.in") {
        if (!bobId) bobId = rows[0].id;
      }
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
