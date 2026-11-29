import { withTransaction } from "../lib/db";
import { ValidationError } from "../lib/errors";
import { reclaimExpiredHolds, type HoldRecord } from "./booking-service";

// HIGH-1: Throttle the lazy reclaim so that the 10s client poll from 50 browsers
// doesn't fire 50 × reclaimExpiredHolds write-transactions per 10 seconds.
// The background sweeper already runs every 15 s, so skip the reclaim if one
// happened within the last 12 seconds.
let lastReclaimTs = 0;
const RECLAIM_THROTTLE_MS = 12_000;

export interface EventRecord {
  id: string;
  organizer_id: string;
  name: string;
  category: string | null;
  event_date: string | null;
  venue: string | null;
  total_capacity: number;
  available_seats: number;
  created_at: string;
}

export interface EventWithUserHolds extends EventRecord {
  activeHolds: HoldRecord[];
}

export interface CreateEventInput {
  organizerId: string;
  name: string;
  totalCapacity: number;
  category?: string | null;
  eventDate?: string | null;
  venue?: string | null;
}

export async function createEvent(
  input: CreateEventInput
): Promise<EventRecord> {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) {
    throw new ValidationError("Event name is required.");
  }

  if (!Number.isInteger(input.totalCapacity) || input.totalCapacity < 1) {
    throw new ValidationError("Total capacity must be a positive integer.");
  }

  let parsedDate: string | null = null;
  if (input.eventDate && input.eventDate.trim().length > 0) {
    const dt = new Date(input.eventDate);
    if (Number.isNaN(dt.getTime())) {
      throw new ValidationError("Event date must be a valid date/time.");
    }
    parsedDate = dt.toISOString();
  }

  const category =
    input.category && input.category.trim().length > 0
      ? input.category.trim()
      : null;
  const venue =
    input.venue && input.venue.trim().length > 0 ? input.venue.trim() : null;

  return withTransaction(async (client) => {
    const { rows } = await client.query<EventRecord>(
      `INSERT INTO events (
         organizer_id, name, category, event_date, venue, total_capacity, available_seats
       )
       VALUES ($1, $2, $3, $4, $5, $6, $6)
       RETURNING *`,
      [
        input.organizerId,
        name,
        category,
        parsedDate,
        venue,
        input.totalCapacity,
      ]
    );
    return rows[0];
  });
}

export async function listEventsWithUserHolds(
  userId: string | null
): Promise<EventWithUserHolds[]> {
  return withTransaction(async (client) => {
    // G2 lazy expiry — throttled to avoid write-lock storms on polling clients.
    const now = Date.now();
    if (now - lastReclaimTs > RECLAIM_THROTTLE_MS) {
      await reclaimExpiredHolds(client);
      lastReclaimTs = now;
    }

    const { rows: events } = await client.query<EventRecord>(
      `SELECT *
       FROM events
       ORDER BY event_date ASC NULLS LAST, created_at DESC`
    );

    const holdsByEvent = new Map<string, HoldRecord[]>();
    if (userId) {
      const { rows: activeHolds } = await client.query<HoldRecord>(
        `SELECT *
         FROM holds
         WHERE user_id = $1
           AND status = 'ACTIVE'
           AND expires_at > NOW()
         ORDER BY created_at ASC`,
        [userId]
      );

      for (const hold of activeHolds) {
        const list = holdsByEvent.get(hold.event_id) ?? [];
        list.push(hold);
        holdsByEvent.set(hold.event_id, list);
      }
    }

    return events.map((ev) => ({
      ...ev,
      activeHolds: holdsByEvent.get(ev.id) ?? [],
    }));
  });
}

export async function addEventCapacity(
  eventId: string,
  additionalSeats: number
): Promise<EventRecord> {
  if (!Number.isInteger(additionalSeats) || additionalSeats < 1) {
    throw new ValidationError("additionalSeats must be an integer >= 1.");
  }

  return withTransaction(async (client) => {
    const { rows } = await client.query<EventRecord>(
      `UPDATE events
       SET total_capacity = total_capacity + $2,
           available_seats = available_seats + $2
       WHERE id = $1
       RETURNING *`,
      [eventId, additionalSeats]
    );

    if (rows.length === 0) {
      throw new ValidationError("Event not found.");
    }
    return rows[0];
  });
}
