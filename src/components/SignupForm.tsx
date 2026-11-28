"use client";

import { useState, useCallback, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/components/AuthProvider";

export default function SignupForm() {
  const router = useRouter();
  const { refresh } = useAuth();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const handleSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      setError("");
      setBusy(true);

      try {
        const res = await fetch("/api/auth/signup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fullName, email, password }),
        });

        const data = await res.json();
        if (!res.ok) {
          setError(data.message || "Sign-up failed.");
          return;
        }

        await refresh();
        router.push("/");
      } catch {
        setError("Network error. Please try again.");
      } finally {
        setBusy(false);
      }
    },
    [fullName, email, password, refresh, router]
  );

  return (
    <div className="auth-split-wrap">
      <div className="auth-split-grid">
        <div className="auth-hero-panel">
          <div>
            <h2>Atomic Seat Locks. Built on PostgreSQL.</h2>
            <p className="auth-hero-sub">
              Every hold and confirmation runs inside an explicit ACID transaction with zero application-level race conditions.
            </p>
          </div>
          <div style={{ fontSize: "0.85rem", color: "rgba(255,255,255,0.8)", lineHeight: 1.7 }}>
            <div>✔ G1 — Conditional SQL seat decrement</div>
            <div>✔ G2 — 2-minute TTL + automatic sweeper</div>
            <div>✔ G3 — Idempotent confirmation keys</div>
            <div>✔ G4 — Server-side JWT ownership guards</div>
            <div>✔ G5 — Real-time ledger reconciliation</div>
          </div>
        </div>

        <div className="auth-card">
          <div className="auth-card-header">
            <div style={{ fontSize: "1.6rem" }}>🎟️</div>
            <h1>Create your account</h1>
            <p className="subtitle">Join SaveSlot to create events and reserve seats.</p>
          </div>

          {error && <div className="form-error">{error}</div>}

          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label htmlFor="fullName">Full Name</label>
              <input
                id="fullName"
                type="text"
                autoComplete="name"
                placeholder="Priya Sharma"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="priya@example.in"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="password">Password (min 8 chars)</label>
              <input
                id="password"
                type="password"
                autoComplete="new-password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              style={{ width: "100%" }}
              disabled={busy}
            >
              {busy ? "Creating account…" : "Create Account"}
            </button>
          </form>

          <div className="auth-divider">or</div>

          <p className="form-footer">
            Already have an account? <Link href="/login">Sign in</Link>
          </p>

          <Link href="/" className="btn-visitor-pill">
            Browse Events as Visitor (Read-Only)
          </Link>
        </div>
      </div>
    </div>
  );
}
