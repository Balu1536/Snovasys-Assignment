"use client";

import { useEffect, useState, useCallback } from "react";
import { useAuth } from "@/components/AuthProvider";
import EventRow from "@/components/EventRow";
import CreateEventDialog from "@/components/CreateEventDialog";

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
  const [events, setEvents] = useState<EventData[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);

  const fetchEvents = useCallback(async () => {
    try {
      const res = await fetch("/api/events");
      const data = await res.json();
      setEvents(data.events ?? []);
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  // Auto-refresh every 10 seconds so availability stays live
  useEffect(() => {
    const id = setInterval(fetchEvents, 10_000);
    return () => clearInterval(id);
  }, [fetchEvents]);

  return (
    <>
      <div className="page-header">
        <h1>Events</h1>
        {user && (
          <button
            className="btn btn-primary"
            onClick={() => setDialogOpen(true)}
          >
            + Create Event
          </button>
        )}
      </div>

      {loading ? (
        <div className="empty-state">
          <div className="spinner" style={{ margin: "0 auto" }} />
        </div>
      ) : events.length === 0 ? (
        <div className="empty-state">No events yet. Create the first one!</div>
      ) : (
        <div className="event-list">
          {events.map((ev) => (
            <EventRow key={ev.id} event={ev} onMutated={fetchEvents} />
          ))}
        </div>
      )}

      <CreateEventDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onCreated={fetchEvents}
      />
    </>
  );
}
