"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import Navbar from "@/components/Navbar";
import { useAuth } from "@/components/AuthProvider";

interface LedgerEvent {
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

interface LedgerTotals {
  totalCapacity: number;
  availableSeats: number;
  activeHolds: number;
  confirmedBookings: number;
  allReconciled: boolean;
}

export default function LedgerDashboard() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [events, setEvents] = useState<LedgerEvent[]>([]);
  const [totals, setTotals] = useState<LedgerTotals>({
    totalCapacity: 0,
    availableSeats: 0,
    activeHolds: 0,
    confirmedBookings: 0,
    allReconciled: true,
  });
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);

  const fetchLedger = useCallback(async (manual = false) => {
    if (manual) setVerifying(true);
    try {
      const res = await fetch("/api/ledger");
      const data = await res.json();
      setEvents(data.events ?? []);
      if (data.totals) setTotals(data.totals);
    } catch {
      // silent
    } finally {
      setLoading(false);
      setVerifying(false);
    }
  }, []);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (!authLoading && user && user.role !== "ADMIN") {
      router.push("/");
      return;
    }
    if (user?.role === "ADMIN") {
      fetchLedger();
      const id = setInterval(() => fetchLedger(), 10_000);
      return () => clearInterval(id);
    }
  }, [user, authLoading, router, fetchLedger]);

  const formatDate = (d: string | null) => {
    if (!d) return "Flexible date";
    try {
      return new Date(d).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
    } catch {
      return d;
    }
  };

  return (
    <>
      <Navbar />
      <main className="container">
        <div className="page-header-block">
          <h1>Organizer &amp; Capacity Ledger</h1>
          <p>
            Track live seat inventories and verify concurrency-safe ledger balances (G5) in real time.
          </p>
        </div>

        <div className="kpi-grid">
          <div className="kpi-card">
            <span className="kpi-pill" style={{ background: "#F3F4F6", color: "#374151" }}>
              Total Capacity
            </span>
            <div className="kpi-value">{totals.totalCapacity}</div>
            <div className="kpi-sub">Across all published events</div>
          </div>

          <div className="kpi-card">
            <span className="kpi-pill" style={{ background: "#059669", color: "#fff" }}>
              Available Seats
            </span>
            <div className="kpi-value">{totals.availableSeats}</div>
            <div className="kpi-sub">Directly bookable inventory</div>
          </div>

          <div className="kpi-card">
            <span className="kpi-pill" style={{ background: "#D97706", color: "#fff" }}>
              Active 2-Min Holds
            </span>
            <div className="kpi-value">{totals.activeHolds}</div>
            <div className="kpi-sub">Currently reserved by users</div>
          </div>

          <div className="kpi-card">
            <span className="kpi-pill" style={{ background: "#2563EB", color: "#fff" }}>
              Confirmed Bookings
            </span>
            <div className="kpi-value">{totals.confirmedBookings}</div>
            <div className="kpi-sub">
              <span
                className="pill"
                style={{
                  padding: "2px 8px",
                  fontSize: "0.7rem",
                  background: totals.allReconciled ? "#ECFDF5" : "#FEF2F2",
                  color: totals.allReconciled ? "#059669" : "#DC2626",
                }}
              >
                {totals.allReconciled ? "✔ Ledger Balanced (G5)" : "✖ Mismatch"}
              </span>
            </div>
          </div>
        </div>

        <div className="ledger-table-card">
          <div className="ledger-table-header">
            <strong style={{ fontSize: "1.05rem" }}>
              Managed Events &amp; Live Capacity Ledger
            </strong>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => fetchLedger(true)}
              disabled={verifying}
            >
              {verifying ? "Verifying…" : "Verify Ledger (G5)"}
            </button>
          </div>

          {loading ? (
            <div className="empty-state">
              <div className="spinner" style={{ margin: "0 auto" }} />
            </div>
          ) : events.length === 0 ? (
            <div className="empty-state">No events to audit yet.</div>
          ) : (
            <div className="ledger-table-wrap">
              <table className="ledger-table">
                <thead>
                  <tr>
                    <th>Event Details</th>
                    <th>Utilization</th>
                    <th>Available</th>
                    <th>Active Holds</th>
                    <th>Confirmed</th>
                    <th>Total</th>
                    <th>G5 Check</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((ev) => {
                    const used = ev.active_holds + ev.confirmed_bookings;
                    const usedPct =
                      ev.total_capacity > 0
                        ? Math.round((used / ev.total_capacity) * 1000) / 10
                        : 0;
                    const confirmedPct =
                      ev.total_capacity > 0
                        ? (ev.confirmed_bookings / ev.total_capacity) * 100
                        : 0;
                    const heldPct =
                      ev.total_capacity > 0
                        ? (ev.active_holds / ev.total_capacity) * 100
                        : 0;

                    return (
                      <tr key={ev.id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{ev.name}</div>
                          <div style={{ fontSize: "0.76rem", color: "var(--color-text-secondary)" }}>
                            📅 {formatDate(ev.event_date)}
                          </div>
                        </td>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <div className="progress-track">
                              <div
                                className="progress-confirmed"
                                style={{ width: `${confirmedPct}%` }}
                              />
                              <div
                                className="progress-held"
                                style={{ width: `${heldPct}%` }}
                              />
                            </div>
                            <span className="mono" style={{ fontSize: "0.78rem" }}>
                              {usedPct}%
                            </span>
                          </div>
                        </td>
                        <td className="mono" style={{ fontWeight: 600 }}>
                          {ev.available_seats}
                        </td>
                        <td className="mono" style={{ fontWeight: 600 }}>
                          {ev.active_holds}
                        </td>
                        <td className="mono" style={{ fontWeight: 600 }}>
                          {ev.confirmed_bookings}
                        </td>
                        <td className="mono" style={{ fontWeight: 700 }}>
                          {ev.total_capacity}
                        </td>
                        <td>
                          <span
                            className={
                              ev.reconciled ? "badge-confirmed" : "badge-cancelled"
                            }
                          >
                            {ev.reconciled ? "Balanced" : "Mismatch"}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </>
  );
}
