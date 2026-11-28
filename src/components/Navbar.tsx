"use client";

import Link from "next/link";
import { useAuth } from "./AuthProvider";

export default function Navbar() {
  const { user, loading, logout } = useAuth();

  return (
    <nav className="navbar">
      <Link href="/" className="navbar-brand">
        SaveSlot
      </Link>

      <div className="navbar-links">
        {loading ? null : user ? (
          <>
            <Link href="/">Events</Link>
            <Link href="/bookings">My Bookings</Link>
            <span className="navbar-user">{user.fullName}</span>
            <button className="btn-nav" onClick={logout}>
              Logout
            </button>
          </>
        ) : (
          <>
            <Link href="/">Browse</Link>
            <Link href="/login">Login</Link>
            <Link href="/signup">Sign Up</Link>
          </>
        )}
      </div>
    </nav>
  );
}
