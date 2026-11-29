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
  const [addSeatsEvent, setAddSeatsEvent] = useState<LedgerEvent | null>(null);
  const [additionalSeats, setAdditionalSeats] = useState(10);
  const [savingSeats, setSavingSeats] = useState(false);
  const [auditEvent, setAuditEvent] = useState<LedgerEvent | null>(null);

  const fetchLedger = useCallback(async (manual = false) => {
    if (manual) setVerifying(true);
    try {
      const res = await fetch("/api/ledger");
      const data = await res.json();
      const nextEvents = data.events ?? [];
      setEvents((prev) => {
        if (JSON.stringify(prev) === JSON.stringify(nextEvents)) return prev;
        return nextEvents;
      });
      if (data.totals) setTotals(data.totals);
    } catch {
      // silent
    } finally {
      setLoading(false);
      setVerifying(false);
    }
  }, []);

  const handleAddSeats = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addSeatsEvent || additionalSeats < 1) return;
    setSavingSeats(true);
    try {
      const res = await fetch("/api/events", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: addSeatsEvent.id,
          additionalSeats: Number(additionalSeats),
        }),
      });
      if (res.ok) {
        setAddSeatsEvent(null);
        await fetchLedger(true);
      }
    } finally {
      setSavingSeats(false);
    }
  };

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
                    <th>Actions</th>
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
                        <td>
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              style={{ padding: "4px 8px", fontSize: "0.75rem" }}
                              onClick={() => {
                                setAddSeatsEvent(ev);
                                setAdditionalSeats(10);
                              }}
                            >
                              + Add Seats
                            </button>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              style={{ padding: "4px 8px", fontSize: "0.75rem" }}
                              onClick={() => setAuditEvent(ev)}
                            >
                              View Ledger
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Add Seats Modal */}
        {addSeatsEvent && (
          <div className="dialog-overlay" onClick={() => setAddSeatsEvent(null)}>
            <div className="dialog-card" onClick={(e) => e.stopPropagation()}>
              <h2>Add Seats to Inventory</h2>
              <p style={{ fontSize: "0.85rem", color: "var(--color-text-secondary)", marginBottom: 16 }}>
                Increasing capacity for <strong>{addSeatsEvent.name}</strong>.
              </p>
              <form onSubmit={handleAddSeats}>
                <div className="form-group">
                  <label htmlFor="additional-seats">Number of Seats to Add</label>
                  <input
                    id="additional-seats"
                    type="number"
                    min={1}
                    max={1000}
                    value={additionalSeats}
                    onChange={(e) => setAdditionalSeats(Number(e.target.value))}
                    required
                  />
                </div>
                <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 20 }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setAddSeatsEvent(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={savingSeats || additionalSeats < 1}
                  >
                    {savingSeats ? "Adding…" : "Add Seats"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* View Ledger Audit Breakdown Modal */}
        {auditEvent && (
          <div className="dialog-overlay" onClick={() => setAuditEvent(null)}>
            <div className="dialog-card" style={{ maxWidth: 540 }} onClick={(e) => e.stopPropagation()}>
              <h2>Live Capacity Ledger Audit (G5)</h2>
              <div style={{ marginTop: 12, padding: 12, background: "var(--color-surface)", borderRadius: 6, border: "1px solid var(--color-border)" }}>
                <strong style={{ fontSize: "1rem" }}>{auditEvent.name}</strong>
                <div style={{ fontSize: "0.8rem", color: "var(--color-text-secondary)", marginTop: 4 }}>
                  Venue: {auditEvent.venue || "General Venue"} • Date: {formatDate(auditEvent.event_date)}
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 16 }}>
                <div className="kpi-card" style={{ padding: 12 }}>
                  <span style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)" }}>Total Capacity</span>
                  <div className="mono" style={{ fontSize: "1.3rem", fontWeight: 700 }}>{auditEvent.total_capacity}</div>
                </div>
                <div className="kpi-card" style={{ padding: 12 }}>
                  <span style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)" }}>Available Inventory</span>
                  <div className="mono" style={{ fontSize: "1.3rem", fontWeight: 700, color: "var(--color-emerald)" }}>{auditEvent.available_seats}</div>
                </div>
                <div className="kpi-card" style={{ padding: 12 }}>
                  <span style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)" }}>Active 2-Min Holds</span>
                  <div className="mono" style={{ fontSize: "1.3rem", fontWeight: 700, color: "var(--color-amber)" }}>{auditEvent.active_holds}</div>
                </div>
                <div className="kpi-card" style={{ padding: 12 }}>
                  <span style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)" }}>Confirmed Bookings</span>
                  <div className="mono" style={{ fontSize: "1.3rem", fontWeight: 700, color: "var(--color-cobalt)" }}>{auditEvent.confirmed_bookings}</div>
                </div>
              </div>

              <div style={{ marginTop: 16, padding: 12, borderRadius: 6, background: auditEvent.reconciled ? "#ECFDF5" : "#FEF2F2", border: auditEvent.reconciled ? "1px solid #A7F3D0" : "1px solid #FECACA" }}>
                <div style={{ fontWeight: 600, color: auditEvent.reconciled ? "#059669" : "#DC2626", fontSize: "0.88rem" }}>
                  {auditEvent.reconciled ? "✔ G5 Reconciliation Invariant Holds True" : "✖ Invariant Discrepancy Detected"}
                </div>
                <div className="mono" style={{ fontSize: "0.78rem", color: "#374151", marginTop: 4 }}>
                  {auditEvent.available_seats} (Available) + {auditEvent.active_holds} (Held) + {auditEvent.confirmed_bookings} (Confirmed) = {auditEvent.total_capacity} (Capacity)
                </div>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 20 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setAuditEvent(null)}
                >
                  Close Audit View
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </>
  );
}
