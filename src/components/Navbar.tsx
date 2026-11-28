"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "./AuthProvider";

interface NavbarProps {
  onCreateEvent?: () => void;
}

export default function Navbar({ onCreateEvent }: NavbarProps) {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  const isAdmin = user?.role === "ADMIN";

  const initials = user?.fullName
    ? user.fullName
        .split(" ")
        .map((n) => n[0])
        .slice(0, 2)
        .join("")
        .toUpperCase()
    : "";

  const handleCreateClick = () => {
    if (onCreateEvent) {
      onCreateEvent();
    } else {
      router.push("/?create=1");
    }
  };

  return (
    <nav className="navbar">
      <div className="navbar-left">
        <Link href={isAdmin ? "/ledger" : "/"} className="navbar-brand">
          SaveSlot
        </Link>

        <div className="navbar-nav">
          <Link
            href="/"
            className={`navbar-link${pathname === "/" ? " active" : ""}`}
          >
            Browse Events
          </Link>
          {user && !isAdmin && (
            <Link
              href="/bookings"
              className={`navbar-link${pathname === "/bookings" ? " active" : ""}`}
            >
              My Holds &amp; Bookings
            </Link>
          )}
          {isAdmin && (
            <Link
              href="/ledger"
              className={`navbar-link${pathname === "/ledger" ? " active" : ""}`}
            >
              Ledger Audit
            </Link>
          )}
        </div>
      </div>

      <div className="navbar-right">
        {loading ? null : user ? (
          <>
            {isAdmin && (
              <button className="btn-nav-create" onClick={handleCreateClick}>
                + Create Event
              </button>
            )}
            <span className="navbar-user-pill">
              <span className="navbar-avatar">{initials}</span>
              <span>
                {user.fullName}
                {isAdmin ? " (Admin)" : ""}
              </span>
            </span>
            <button className="btn-nav" onClick={logout}>
              Logout
            </button>
          </>
        ) : (
          <>
            <Link
              href="/login"
              className={`navbar-link${pathname === "/login" ? " active" : ""}`}
            >
              Sign In
            </Link>
            <Link href="/signup" className="btn-nav-create">
              Sign Up
            </Link>
          </>
        )}
      </div>
    </nav>
  );
}
