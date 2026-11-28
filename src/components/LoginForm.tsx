"use client";

import { useState, useCallback, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/components/AuthProvider";

export default function LoginForm() {
  const router = useRouter();
  const { refresh } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const performLogin = useCallback(
    async (targetEmail: string, targetPassword: string) => {
      setError("");
      setBusy(true);

      try {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: targetEmail, password: targetPassword }),
        });

        const data = await res.json();
        if (!res.ok) {
          setError(data.message || "Login failed.");
          return;
        }

        await refresh();
        if (data.user?.role === "ADMIN") {
          router.push("/ledger");
        } else {
          router.push("/");
        }
      } catch {
        setError("Network error. Please try again.");
      } finally {
        setBusy(false);
      }
    },
    [refresh, router]
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    performLogin(email, password);
  };

  return (
    <div className="auth-split-wrap">
      <div className="auth-split-grid">
        <div className="auth-hero-panel">
          <div>
            <h2>Zero-Oversell Ticketing. Guaranteed.</h2>
            <p className="auth-hero-sub">
              Live seat inventory &amp; 2-minute hold protection for high-concurrency events.
            </p>

            <div className="auth-preview-widget">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 8,
                }}
              >
                <strong style={{ fontSize: "0.9rem" }}>
                  PostgreSQL Concurrency Workshop
                </strong>
                <span className="mono" style={{ fontWeight: 700, fontSize: "0.95rem" }}>
                  ⏱ 02:00
                </span>
              </div>
              <div
                style={{
                  height: 8,
                  borderRadius: 999,
                  background: "#E5E7EB",
                  overflow: "hidden",
                  display: "flex",
                  marginBottom: 8,
                }}
              >
                <div style={{ width: "60%", background: "#059669" }} />
                <div style={{ width: "20%", background: "#D97706" }} />
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 12,
                  fontSize: "0.72rem",
                  color: "#4B5563",
                }}
              >
                <span>● Available</span>
                <span>● Held (2m TTL)</span>
                <span>● Confirmed</span>
              </div>
            </div>
          </div>

          <div>
            <div className="auth-demo-section-label">One-Click Demo Access</div>
            <div className="auth-demo-buttons">
              <button
                type="button"
                className="btn-demo-access"
                disabled={busy}
                onClick={() => performLogin("alice@saveslot.dev", "DemoPass123!")}
              >
                <div>Alice — Admin</div>
                <small>alice@saveslot.dev • Live Ledger</small>
              </button>
              <button
                type="button"
                className="btn-demo-access"
                disabled={busy}
                onClick={() => performLogin("bob@saveslot.dev", "DemoPass123!")}
              >
                <div>Bob — Customer</div>
                <small>bob@saveslot.dev • Seat Holds</small>
              </button>
            </div>
          </div>
        </div>

        <div className="auth-card">
          <div className="auth-card-header">
            <div style={{ fontSize: "1.6rem" }}>🎟️</div>
            <h1>Sign in to SaveSlot</h1>
            <p className="subtitle">
              Hold seats for 2 minutes and confirm bookings with zero oversells.
            </p>
          </div>

          {error && <div className="form-error">{error}</div>}

          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="password">Password</label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              style={{ width: "100%" }}
              disabled={busy}
            >
              {busy ? "Signing in…" : "Sign In"}
            </button>
          </form>

          <div className="auth-divider">or</div>

          <p className="form-footer">
            New here? <Link href="/signup">Create an account</Link>
          </p>

          <Link href="/" className="btn-visitor-pill">
            Browse Events as Visitor (Read-Only)
          </Link>
        </div>
      </div>
    </div>
  );
}
