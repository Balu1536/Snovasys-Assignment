"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import Navbar from "@/components/Navbar";
import EventRow from "@/components/EventRow";
import CreateEventDialog from "@/components/CreateEventDialog";
import { useAuth } from "@/components/AuthProvider";

interface HoldInfo {
  id: string;
  seat_count: number;
  expires_at: string;
}

interface EventData {
  id: string;
  name: string;
  category: string | null;
  event_date: string | null;
  venue: string | null;
  total_capacity: number;
  available_seats: number;
  activeHolds: HoldInfo[];
}

export default function EventsPageContent() {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const [events, setEvents] = useState<EventData[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [activeFilter, setActiveFilter] = useState("ALL");

  const fetchEvents = useCallback(async () => {
    try {
      const res = await fetch("/api/events");
      const data = await res.json();
      const nextList = data.events ?? [];
      setEvents((prev) => {
        if (JSON.stringify(prev) === JSON.stringify(nextList)) {
          return prev;
        }
        return nextList;
      });
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchEvents();
    if (
      isAdmin &&
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("create") === "1"
    ) {
      setDialogOpen(true);
    }
  }, [fetchEvents, isAdmin]);

  useEffect(() => {
    const id = setInterval(fetchEvents, 10_000);
    return () => clearInterval(id);
  }, [fetchEvents]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const ev of events) {
      if (ev.category) set.add(ev.category);
    }
    return Array.from(set);
  }, [events]);

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((ev) => {
      if (activeFilter === "AVAILABLE" && ev.available_seats <= 0) {
        return false;
      }
      if (
        activeFilter !== "ALL" &&
        activeFilter !== "AVAILABLE" &&
        ev.category !== activeFilter
      ) {
        return false;
      }
      if (q) {
        const hay = `${ev.name} ${ev.venue ?? ""} ${ev.category ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [events, search, activeFilter]);

  return (
    <>
      <Navbar onCreateEvent={() => setDialogOpen(true)} />

      <main className="container">
        <div className="filter-bar">
          <div className="search-input-wrap">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              className="search-input"
              type="search"
              placeholder="Search events..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <button
            className={`filter-chip${activeFilter === "ALL" ? " active" : ""}`}
            onClick={() => setActiveFilter("ALL")}
          >
            All Events
          </button>
          <button
            className={`filter-chip${activeFilter === "AVAILABLE" ? " active" : ""}`}
            onClick={() => setActiveFilter("AVAILABLE")}
          >
            Available Only
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              className={`filter-chip${activeFilter === cat ? " active" : ""}`}
              onClick={() => setActiveFilter(cat)}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="hero-banner">
          <div className="hero-banner-title">
            <span>Live Seat Inventory • Zero Oversells Guaranteed</span>
            <span title="PostgreSQL ACID Locked" style={{ color: "var(--color-navy)" }}>
              ✔
            </span>
          </div>
          <p className="hero-banner-sub">
            Browse upcoming high-concurrency events and secure 2-minute seat holds.
          </p>
        </div>

        {loading ? (
          <div className="empty-state">
            <div className="spinner" style={{ margin: "0 auto" }} />
          </div>
        ) : filteredEvents.length === 0 ? (
          <div className="empty-state">
            No matching events found. Try clearing your filter or create a new event!
          </div>
        ) : (
          <div className="event-list">
            {filteredEvents.map((ev) => (
              <EventRow key={ev.id} event={ev} onMutated={fetchEvents} />
            ))}
          </div>
        )}

        {isAdmin && (
          <CreateEventDialog
            open={dialogOpen}
            onClose={() => setDialogOpen(false)}
            onCreated={fetchEvents}
          />
        )}
      </main>
    </>
  );
}
