"use client";

import { useEffect, useState, useRef, useCallback } from "react";

interface HoldDrawerProps {
  holdId: string;
  seatCount: number;
  expiresAt: string;
  onConfirmed: () => void;
  onReleased: () => void;
}

export default function HoldDrawer({
  holdId,
  seatCount,
  expiresAt,
  onConfirmed,
  onReleased,
}: HoldDrawerProps) {
  const [secondsLeft, setSecondsLeft] = useState(() => {
    return Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const idempotencyKeyRef = useRef(crypto.randomUUID());

  useEffect(() => {
    const interval = setInterval(() => {
      const remaining = Math.max(
        0,
        Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000)
      );
      setSecondsLeft(remaining);
      if (remaining <= 0) {
        clearInterval(interval);
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [expiresAt]);

  const expired = secondsLeft <= 0;
  const minutes = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const seconds = String(secondsLeft % 60).padStart(2, "0");

  const handleConfirm = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/holds/${holdId}/confirm`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKeyRef.current },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.message || `Error ${res.status}`);
        return;
      }
      onConfirmed();
    } catch {
      setError("Network error.");
    } finally {
      setBusy(false);
    }
  }, [holdId, onConfirmed]);

  const handleRelease = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/holds/${holdId}/cancel`, {
        method: "POST",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.message || `Error ${res.status}`);
        return;
      }
      onReleased();
    } catch {
      setError("Network error.");
    } finally {
      setBusy(false);
    }
  }, [holdId, onReleased]);

  return (
    <div className="hold-drawer">
      <div className="hold-drawer-info">
        <span className={`hold-timer mono${expired ? " expired" : ""}`}>
          {expired ? "00:00" : `${minutes}:${seconds}`}
        </span>
        <span className="hold-label">
          Holding <strong className="mono">{seatCount}</strong> seat{seatCount !== 1 ? "s" : ""}
          {expired ? " — expired" : ""}
        </span>
      </div>

      {error && (
        <div className="form-error" style={{ marginBottom: 0, fontSize: "0.75rem" }}>
          {error}
        </div>
      )}

      <div className="hold-drawer-actions">
        {!expired && (
          <button
            className="btn btn-primary btn-sm"
            onClick={handleConfirm}
            disabled={busy}
          >
            {busy ? "…" : "Confirm Booking"}
          </button>
        )}
        <button
          className="btn btn-danger btn-sm"
          onClick={handleRelease}
          disabled={busy}
        >
          {expired ? "Dismiss" : "Release Hold"}
        </button>
      </div>
    </div>
  );
}
