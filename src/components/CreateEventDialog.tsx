"use client";

import { useState, useCallback, type FormEvent } from "react";

interface CreateEventDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}

export default function CreateEventDialog({
  open,
  onClose,
  onCreated,
}: CreateEventDialogProps) {
  const [name, setName] = useState("");
  const [totalCapacity, setTotalCapacity] = useState("");
  const [category, setCategory] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [venue, setVenue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setName("");
    setTotalCapacity("");
    setCategory("");
    setEventDate("");
    setVenue("");
    setError("");
  };

  const handleSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      setError("");
      setBusy(true);

      try {
        const res = await fetch("/api/events", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: name.trim(),
            totalCapacity: Number(totalCapacity),
            category: category.trim() || undefined,
            eventDate: eventDate || undefined,
            venue: venue.trim() || undefined,
          }),
        });

        if (!res.ok) {
          const data = await res.json().catch(() => null);
          setError(data?.message || `Error ${res.status}`);
          return;
        }

        reset();
        onCreated();
        onClose();
      } catch {
        setError("Network error.");
      } finally {
        setBusy(false);
      }
    },
    [name, totalCapacity, category, eventDate, venue, onCreated, onClose]
  );

  if (!open) return null;

  return (
    <div className="dialog-overlay" onClick={onClose}>
      <div className="dialog-card" onClick={(e) => e.stopPropagation()}>
        <h2>Create Event</h2>

        {error && <div className="form-error">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="ev-name">Event Name *</label>
            <input
              id="ev-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="ev-capacity">Total Capacity *</label>
            <input
              id="ev-capacity"
              type="number"
              min="1"
              value={totalCapacity}
              onChange={(e) => setTotalCapacity(e.target.value)}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="ev-category">Category</label>
            <input
              id="ev-category"
              type="text"
              placeholder="Concert, Workshop, Bus…"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label htmlFor="ev-date">Event Date</label>
            <input
              id="ev-date"
              type="datetime-local"
              value={eventDate}
              onChange={(e) => setEventDate(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label htmlFor="ev-venue">Venue</label>
            <input
              id="ev-venue"
              type="text"
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
            />
          </div>

          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Creating…" : "Create Event"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
