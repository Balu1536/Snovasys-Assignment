import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { withTransaction } from "@/lib/db";
import { withErrorHandler } from "@/lib/api-utils";
import { reclaimExpiredHolds } from "@/services/booking-service";

export interface EventLedgerRow {
  id: string;
  name: string;
  category: string | null;
  event_date: string | null;
  venue: string | null;
  total_capacity: number;
  available_seats: number;
  active_holds: number;
  confirmed_bookings: number;
  reconciled: boolean;
}

export const GET = withErrorHandler(async () => {
  await requireAdmin();
  const rows = await withTransaction(async (client) => {
    await reclaimExpiredHolds(client);

    const res = await client.query<EventLedgerRow>(
      `SELECT
         e.id,
         e.name,
         e.category,
         e.event_date,
         e.venue,
         e.total_capacity,
         e.available_seats,
         COALESCE((
           SELECT SUM(h.seat_count)::int
           FROM holds h
           WHERE h.event_id = e.id AND h.status = 'ACTIVE' AND h.expires_at > NOW()
         ), 0) AS active_holds,
         COALESCE((
           SELECT SUM(b.seat_count)::int
           FROM bookings b
           WHERE b.event_id = e.id AND b.status = 'CONFIRMED'
         ), 0) AS confirmed_bookings,
         (
           e.available_seats
           + COALESCE((SELECT SUM(h.seat_count)::int FROM holds h WHERE h.event_id = e.id AND h.status = 'ACTIVE' AND h.expires_at > NOW()), 0)
           + COALESCE((SELECT SUM(b.seat_count)::int FROM bookings b WHERE b.event_id = e.id AND b.status = 'CONFIRMED'), 0)
           = e.total_capacity
         ) AS reconciled
       FROM events e
       ORDER BY e.event_date ASC NULLS LAST, e.created_at DESC`
    );
    return res.rows;
  });

  const totals = rows.reduce(
    (acc, r) => ({
      totalCapacity: acc.totalCapacity + r.total_capacity,
      availableSeats: acc.availableSeats + r.available_seats,
      activeHolds: acc.activeHolds + r.active_holds,
      confirmedBookings: acc.confirmedBookings + r.confirmed_bookings,
      allReconciled: acc.allReconciled && r.reconciled,
    }),
    {
      totalCapacity: 0,
      availableSeats: 0,
      activeHolds: 0,
      confirmedBookings: 0,
      allReconciled: true,
    }
  );

  return NextResponse.json({ events: rows, totals });
});
