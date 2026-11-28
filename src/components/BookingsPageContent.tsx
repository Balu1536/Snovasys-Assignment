"use client";

import { useEffect, useState, useCallback, useRef } from "react";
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

function ActiveHoldRow({
  hold,
  onMutated,
}: {
  hold: HoldDetail;
  onMutated: () => void;
}) {
  const [secondsLeft, setSecondsLeft] = useState(() =>
    Math.max(0, Math.floor((new Date(hold.expires_at).getTime() - Date.now()) / 1000))
  );
  const [busy, setBusy] = useState(false);
  const idemKeyRef = useRef(crypto.randomUUID());

  useEffect(() => {
    const interval = setInterval(() => {
      const rem = Math.max(
        0,
        Math.floor((new Date(hold.expires_at).getTime() - Date.now()) / 1000)
      );
      setSecondsLeft(rem);
      if (rem <= 0) {
        clearInterval(interval);
        onMutated();
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [hold.expires_at, onMutated]);

  const urgent = secondsLeft <= 30;
  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const ss = String(secondsLeft % 60).padStart(2, "0");

  const handleConfirm = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/holds/${hold.id}/confirm`, {
        method: "POST",
        headers: { "Idempotency-Key": idemKeyRef.current },
      });
      if (res.ok) onMutated();
    } finally {
      setBusy(false);
    }
  };

  const handleRelease = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/holds/${hold.id}/cancel`, {
        method: "POST",
      });
      if (res.ok) onMutated();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="active-hold-card">
      <div>
        <div className="booking-event" style={{ marginBottom: 8 }}>
          {hold.event_name} — Active Hold:{" "}
          <span className="mono">{hold.seat_count}</span> seat
          {hold.seat_count > 1 ? "s" : ""}
        </div>
        <span className={`hold-timer-pill${urgent ? " urgent" : ""}`}>
          Expires in {mm}:{ss}
        </span>
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        <button
          className="btn btn-secondary btn-sm"
          onClick={handleRelease}
          disabled={busy}
        >
          Release Hold
        </button>
        <button
          className="btn btn-primary btn-sm"
          onClick={handleConfirm}
          disabled={busy || secondsLeft <= 0}
        >
          {busy ? "Confirming…" : "Confirm Booking"}
        </button>
      </div>
    </div>
  );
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
    if (!authLoading && user?.role === "ADMIN") {
      router.push("/ledger");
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
      const res = await fetch(`/api/bookings/${bookingId}/cancel`, {
        method: "POST",
      });
      if (res.ok) fetchData();
    },
    [fetchData]
  );

  const formatDate = (d: string) => {
    try {
      return new Date(d).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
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
      <div className="page-header-block">
        <h1>My Holds &amp; Bookings</h1>
        <p>
          Confirm active holds before their 2-minute timer expires or cancel confirmed bookings to release seats.
        </p>
      </div>

      <section className="bookings-section">
        <h2>Active Holds ({holds.length})</h2>
        {holds.length === 0 ? (
          <div className="empty-state" style={{ padding: "24px 12px" }}>
            No active holds. Browse events to reserve seats!
          </div>
        ) : (
          holds.map((h) => (
            <ActiveHoldRow key={h.id} hold={h} onMutated={fetchData} />
          ))
        )}
      </section>

      <section className="bookings-section">
        <h2>Confirmed &amp; Past Bookings ({bookings.length})</h2>
        {bookings.length === 0 ? (
          <div className="empty-state" style={{ padding: "24px 12px" }}>
            No bookings yet. Hold some seats and confirm!
          </div>
        ) : (
          bookings.map((b) => (
            <div key={b.id} className="booking-card">
              <div>
                <div className="booking-title-row">
                  <span className="booking-event">{b.event_name}</span>
                  <span
                    className={
                      b.status === "CONFIRMED"
                        ? "badge-confirmed"
                        : "badge-cancelled"
                    }
                  >
                    {b.status === "CONFIRMED" ? "Confirmed" : "Cancelled"}
                  </span>
                </div>
                <div className="booking-meta">
                  • <span className="mono">{b.seat_count}</span> seat
                  {b.seat_count > 1 ? "s" : ""}
                  {b.event_venue ? ` • ${b.event_venue}` : ""} • Booked{" "}
                  {formatDate(b.created_at)}
                </div>
              </div>

              {b.status === "CONFIRMED" && (
                <button
                  className="btn btn-danger-outline btn-sm"
                  onClick={() => handleCancelBooking(b.id)}
                >
                  Cancel Booking
                </button>
              )}
            </div>
          ))
        )}
      </section>
    </>
  );
}
