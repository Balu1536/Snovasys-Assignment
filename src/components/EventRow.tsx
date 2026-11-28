"use client";

import { useState, useCallback } from "react";
import HoldDrawer from "./HoldDrawer";
import { useAuth } from "./AuthProvider";

interface HoldInfo {
  id: string;
  seat_count: number;
  expires_at: string;
}

interface EventRowProps {
  event: {
    id: string;
    name: string;
    category: string | null;
    event_date: string | null;
    venue: string | null;
    total_capacity: number;
    available_seats: number;
    activeHolds: HoldInfo[];
  };
  onMutated: () => void;
}

export default function EventRow({ event, onMutated }: EventRowProps) {
  const { user } = useAuth();
  const [seatCount, setSeatCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const available = event.available_seats;
  const capacity = event.total_capacity;
  const pct = capacity > 0 ? available / capacity : 0;
  const soldOut = available <= 0;

  const pillClass = soldOut
    ? "pill pill-sold-out"
    : pct <= 0.1
      ? "pill pill-low"
      : "pill pill-available";

  const pillText = soldOut
    ? "Sold Out"
    : available <= 10
      ? `${available} left`
      : `${available} / ${capacity}`;

  const maxHold = Math.max(0, available);
  const clampedSeat = Math.min(seatCount, maxHold);

  const formatDate = (d: string | null) => {
    if (!d) return null;
    try {
      return new Date(d).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
    } catch {
      return null;
    }
  };

  const handleHold = useCallback(async () => {
    if (!user) {
      window.location.href = "/login";
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/holds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId: event.id, seatCount: clampedSeat }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.message || `Error ${res.status}`);
        return;
      }
      onMutated();
    } catch {
      setError("Network error.");
    } finally {
      setBusy(false);
    }
  }, [user, event.id, clampedSeat, onMutated]);

  return (
    <>
      <div className="event-row">
        <div className="event-info">
          <div className="event-name">{event.name}</div>
          <div className="event-meta">
            {event.category && <span>{event.category}</span>}
            {event.venue && <span>{event.venue}</span>}
            {formatDate(event.event_date) && <span>{formatDate(event.event_date)}</span>}
          </div>
          {error && (
            <div className="form-error" style={{ marginTop: 6, marginBottom: 0 }}>
              {error}
            </div>
          )}
        </div>

        <div className="event-actions">
          <span className={pillClass}>{pillText}</span>

          {!soldOut && (
            <>
              <div className="stepper">
                <button
                  onClick={() => setSeatCount((c) => Math.max(1, c - 1))}
                  disabled={clampedSeat <= 1}
                  aria-label="Decrease seat count"
                >
                  −
                </button>
                <span className="stepper-value">{clampedSeat}</span>
                <button
                  onClick={() => setSeatCount((c) => Math.min(maxHold, c + 1))}
                  disabled={clampedSeat >= maxHold}
                  aria-label="Increase seat count"
                >
                  +
                </button>
              </div>

              <button
                className="btn btn-primary btn-sm"
                onClick={handleHold}
                disabled={busy || clampedSeat < 1}
              >
                {busy ? "…" : "Hold Seats"}
              </button>
            </>
          )}
        </div>
      </div>

      {event.activeHolds.map((hold) => (
        <HoldDrawer
          key={hold.id}
          holdId={hold.id}
          seatCount={hold.seat_count}
          expiresAt={hold.expires_at}
          onConfirmed={onMutated}
          onReleased={onMutated}
        />
      ))}
    </>
  );
}
