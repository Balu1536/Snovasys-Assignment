"use client";

import { useEffect, useState, useCallback } from "react";
import { useAuth } from "@/components/AuthProvider";
import { useRouter } from "next/navigation";

interface HoldDetail {
  id: string;
  event_id: string;
  seat_count: number;
  status: string;
  expires_at: string;
  created_at: string;
  event_name: string;
  event_category: string | null;
  event_date: string | null;
  event_venue: string | null;
}

interface BookingDetail {
  id: string;
  hold_id: string;
  event_id: string;
  seat_count: number;
  status: string;
  created_at: string;
  event_name: string;
  event_category: string | null;
  event_date: string | null;
  event_venue: string | null;
}

export default function BookingsPageContent() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [holds, setHolds] = useState<HoldDetail[]>([]);
  const [bookings, setBookings] = useState<BookingDetail[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch("/api/bookings");
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      const data = await res.json();
      setHolds(data.activeHolds ?? []);
      setBookings(data.bookings ?? []);
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) fetchData();
  }, [user, authLoading, router, fetchData]);

  useEffect(() => {
    const id = setInterval(fetchData, 10_000);
    return () => clearInterval(id);
  }, [fetchData]);

  const handleCancelBooking = useCallback(
    async (bookingId: string) => {
      try {
        const res = await fetch(`/api/bookings/${bookingId}/cancel`, {
          method: "POST",
        });
        if (res.ok) fetchData();
      } catch {
        // silent
      }
    },
    [fetchData]
  );

  const handleReleaseHold = useCallback(
    async (holdId: string) => {
      try {
        const res = await fetch(`/api/holds/${holdId}/cancel`, {
          method: "POST",
        });
        if (res.ok) fetchData();
      } catch {
        // silent
      }
    },
    [fetchData]
  );

  const handleConfirmHold = useCallback(
    async (holdId: string) => {
      try {
        const key = crypto.randomUUID();
        const res = await fetch(`/api/holds/${holdId}/confirm`, {
          method: "POST",
          headers: { "Idempotency-Key": key },
        });
        if (res.ok) fetchData();
      } catch {
        // silent
      }
    },
    [fetchData]
  );

  const formatDate = (d: string) => {
    try {
      return new Date(d).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return d;
    }
  };

  if (authLoading || loading) {
    return (
      <div className="empty-state">
        <div className="spinner" style={{ margin: "0 auto" }} />
      </div>
    );
  }

  return (
    <>
      <div className="page-header">
        <h1>My Bookings</h1>
      </div>

      {/* Active Holds */}
      {holds.length > 0 && (
        <section className="bookings-section">
          <h2>Active Holds</h2>
          {holds.map((h) => {
            const secondsLeft = Math.max(
              0,
              Math.floor((new Date(h.expires_at).getTime() - Date.now()) / 1000)
            );
            const mm = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
            const ss = String(secondsLeft % 60).padStart(2, "0");

            return (
              <div key={h.id} className="booking-card">
                <div className="booking-info">
                  <div className="booking-event">{h.event_name}</div>
                  <div className="booking-meta">
                    <span className="mono">{h.seat_count} seat{h.seat_count > 1 ? "s" : ""}</span>
                    <span className="hold-timer mono" style={{ fontSize: "0.85rem" }}>
                      {mm}:{ss}
                    </span>
                    {h.event_category && <span>{h.event_category}</span>}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button className="btn btn-primary btn-sm" onClick={() => handleConfirmHold(h.id)}>
                    Confirm
                  </button>
                  <button className="btn btn-danger btn-sm" onClick={() => handleReleaseHold(h.id)}>
                    Release
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* Bookings */}
      <section className="bookings-section">
        <h2>Bookings</h2>
        {bookings.length === 0 ? (
          <div className="empty-state">No bookings yet. Hold some seats and confirm!</div>
        ) : (
          bookings.map((b) => (
            <div key={b.id} className="booking-card">
              <div className="booking-info">
                <div className="booking-event">{b.event_name}</div>
                <div className="booking-meta">
                  <span className="mono">{b.seat_count} seat{b.seat_count > 1 ? "s" : ""}</span>
                  <span>{formatDate(b.created_at)}</span>
                  {b.event_category && <span>{b.event_category}</span>}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className={b.status === "CONFIRMED" ? "badge-confirmed" : "badge-cancelled"}>
                  {b.status}
                </span>
                {b.status === "CONFIRMED" && (
                  <button
                    className="btn btn-danger btn-sm"
                    onClick={() => handleCancelBooking(b.id)}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </section>
    </>
  );
}
