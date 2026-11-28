"use client";

import { useState, useEffect, type FormEvent, type ChangeEvent } from "react";
import { useAuth } from "./AuthProvider";

interface ProfileDialogProps {
  open: boolean;
  onClose: () => void;
}

const AVATAR_PRESETS = [
  {
    name: "Priya",
    url: "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=150&auto=format&fit=crop&q=80",
  },
  {
    name: "Arjun",
    url: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80",
  },
  {
    name: "Dev",
    url: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80",
  },
  {
    name: "Maya",
    url: "https://images.unsplash.com/photo-1580489944761-15a19d654956?w=150&auto=format&fit=crop&q=80",
  },
];

export default function ProfileDialog({ open, onClose }: ProfileDialogProps) {
  const { user, refresh } = useAuth();
  const [fullName, setFullName] = useState(user?.fullName ?? "");
  const [avatarUrl, setAvatarUrl] = useState<string>(user?.avatarUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    if (user) {
      setFullName(user.fullName ?? "");
      setAvatarUrl(user.avatarUrl ?? "");
    }
  }, [user]);

  if (!open || !user) return null;

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 2 * 1024 * 1024) {
      setError("Image must be smaller than 2MB.");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setAvatarUrl(reader.result);
        setError("");
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setSuccess(false);

    try {
      const res = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: fullName.trim(),
          avatarUrl: avatarUrl ? avatarUrl.trim() : null,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.message || "Failed to update profile.");
        return;
      }

      await refresh();
      setSuccess(true);
      setTimeout(() => {
        setSuccess(false);
        onClose();
      }, 700);
    } catch {
      setError("Network error while saving profile.");
    } finally {
      setBusy(false);
    }
  };

  const initials = (fullName || user.email)
    .split(" ")
    .map((n) => n[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div className="dialog-overlay" onClick={onClose}>
      <div className="dialog-card profile-dialog-card" onClick={(e) => e.stopPropagation()}>
        <h2>Edit Profile</h2>

        {error && <div className="form-error">{error}</div>}
        {success && (
          <div
            className="form-error"
            style={{ background: "#ECFDF5", color: "#059669", border: "1px solid #A7F3D0" }}
          >
            Profile updated successfully!
          </div>
        )}

        <form onSubmit={handleSubmit}>
          {/* Avatar Preview & Actions */}
          <div className="profile-avatar-section">
            <div className="profile-avatar-preview">
              {avatarUrl ? (
                <img
                  src={avatarUrl}
                  alt={fullName}
                  className="profile-avatar-img"
                  onError={() => setAvatarUrl("")}
                />
              ) : (
                <div className="profile-avatar-initials">{initials}</div>
              )}
            </div>

            <div className="profile-avatar-meta">
              <label className="btn btn-secondary btn-sm" style={{ cursor: "pointer", display: "inline-block" }}>
                Upload Photo
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleFileUpload}
                  style={{ display: "none" }}
                />
              </label>
              {avatarUrl && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => setAvatarUrl("")}
                  style={{ marginLeft: 8 }}
                >
                  Remove
                </button>
              )}
              <div style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)", marginTop: 6 }}>
                PNG, JPG, or WebP up to 2MB.
              </div>
            </div>
          </div>

          {/* Quick Preset Avatars */}
          <div style={{ marginBottom: 18 }}>
            <label style={{ fontSize: "0.78rem", fontWeight: 600, color: "var(--color-text-secondary)", display: "block", marginBottom: 6 }}>
              Or choose a preset photo:
            </label>
            <div style={{ display: "flex", gap: 10 }}>
              {AVATAR_PRESETS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => setAvatarUrl(p.url)}
                  style={{
                    border: avatarUrl === p.url ? "2px solid var(--color-cobalt)" : "1px solid var(--color-border)",
                    padding: 2,
                    borderRadius: "50%",
                    background: "none",
                    cursor: "pointer",
                    lineHeight: 0,
                  }}
                  title={p.name}
                >
                  <img
                    src={p.url}
                    alt={p.name}
                    style={{ width: 34, height: 34, borderRadius: "50%", objectFit: "cover" }}
                  />
                </button>
              ))}
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="prof-name">Full Name *</label>
            <input
              id="prof-name"
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="prof-email">Email (Immutable)</label>
            <input
              id="prof-email"
              type="email"
              value={user.email}
              disabled
              style={{ opacity: 0.7, cursor: "not-allowed" }}
            />
          </div>

          <div className="form-group">
            <label htmlFor="prof-role">Account Role</label>
            <input
              id="prof-role"
              type="text"
              value={user.role === "ADMIN" ? "Organizer / Admin" : "Customer / Attendee"}
              disabled
              style={{ opacity: 0.7, cursor: "not-allowed" }}
            />
          </div>

          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 22 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Saving…" : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
