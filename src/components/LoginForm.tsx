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
          router.push("/events");
        }
      } catch {
        setError("Network error. Please try again.");
      } finally {
        setBusy(false);
      }
    },
    [refresh, router]
  );

  const handleGoogleSignIn = useCallback(async () => {
    setError("");
    setBusy(true);

    try {
      const res = await fetch("/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.message || "Google sign-in failed.");
        return;
      }

      await refresh();
      router.push("/events");
    } catch {
      setError("Network error during Google sign-in.");
    } finally {
      setBusy(false);
    }
  }, [refresh, router]);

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
                <strong style={{ fontSize: "0.95rem" }}>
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
                  fontSize: "0.74rem",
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
                onClick={() => performLogin("priya.sharma@example.in", "DemoPass123!")}
              >
                <div>👤 Priya — Organizer</div>
                <small>(Full Access • Admin)</small>
              </button>
              <button
                type="button"
                className="btn-demo-access"
                disabled={busy}
                onClick={() => performLogin("arjun.mehta@example.in", "DemoPass123!")}
              >
                <div>🎟️ Arjun — Attendee</div>
                <small>(Customer • Seat Holds)</small>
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

          {/* Google Sign-In Button */}
          <button
            type="button"
            className="btn-google-auth"
            onClick={handleGoogleSignIn}
            disabled={busy}
          >
            <svg width="20" height="20" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
              />
            </svg>
            <span>Continue with Google</span>
          </button>

          <div className="auth-divider">or sign in with email</div>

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
              {busy ? "Signing in…" : "Sign In with Email"}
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
