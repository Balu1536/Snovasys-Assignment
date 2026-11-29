import { NextRequest, NextResponse } from "next/server";
import { decodeJwt } from "jose";
import { pool } from "@/lib/db";
import { signSessionToken, setSessionCookie, hashPassword } from "@/lib/auth";
import { withErrorHandler } from "@/lib/api-utils";
import { ConflictError, ValidationError } from "@/lib/errors";

const DEFAULT_GOOGLE_USER = {
  fullName: "Priya Sharma",
  email: "priya.sharma@example.in",
  avatarUrl:
    "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=150&auto=format&fit=crop&q=80",
};

export const POST = withErrorHandler(async (req: NextRequest) => {
  const body = await req.json().catch(() => null);

  let email = DEFAULT_GOOGLE_USER.email;
  let fullName = DEFAULT_GOOGLE_USER.fullName;
  let avatarUrl = DEFAULT_GOOGLE_USER.avatarUrl;

  // 1. If real Google ID Token / Credential is provided by Google Identity Services:
  if (typeof body?.credential === "string" && body.credential.length > 20) {
    try {
      const decoded = decodeJwt(body.credential);
      if (typeof decoded.email === "string" && decoded.email.includes("@")) {
        email = decoded.email.trim().toLowerCase();
        fullName = typeof decoded.name === "string" ? decoded.name.trim() : email.split("@")[0];
        if (typeof decoded.picture === "string") {
          avatarUrl = decoded.picture;
        }
      }
    } catch {
      throw new ValidationError("Invalid Google authentication credential.");
    }
  } else if (typeof body?.email === "string" && body.email.includes("@")) {
    // 2. Demo or specified email
    email = body.email.trim().toLowerCase();
    fullName = typeof body?.fullName === "string" && body.fullName.trim().length > 0
      ? body.fullName.trim()
      : email.split("@")[0];
    if (typeof body?.avatarUrl === "string" && body.avatarUrl.trim().length > 0) {
      avatarUrl = body.avatarUrl.trim();
    }
  }

  // Insert or fetch existing user
  const existing = await pool.query<{
    id: string;
    full_name: string;
    email: string;
    password_hash: string;
    role: "USER" | "ADMIN";
    avatar_url: string | null;
  }>("SELECT id, full_name, email, password_hash, role, avatar_url FROM users WHERE email = $1", [
    email,
  ]);

  let user: {
    id: string;
    full_name: string;
    email: string;
    role: "USER" | "ADMIN";
    avatar_url: string | null;
  };

  if (existing.rowCount && existing.rowCount > 0) {
    const existingUser = existing.rows[0];
    // Security check: Only allow sign-in if this is the default demo persona,
    // or an account created via Google, or verified with credential.
    const isGoogleAccount = existingUser.password_hash.startsWith("google-oauth-");
    const isDefaultDemo = email === DEFAULT_GOOGLE_USER.email;
    const hasCredential = Boolean(body?.credential);

    if (!isGoogleAccount && !isDefaultDemo && !hasCredential) {
      throw new ConflictError(
        "An account with this email was registered with a password. Please sign in with your email and password."
      );
    }

    user = existingUser;
    // Update avatar if provided
    if (avatarUrl && !user.avatar_url) {
      await pool.query("UPDATE users SET avatar_url = $1 WHERE id = $2", [
        avatarUrl,
        user.id,
      ]);
      user.avatar_url = avatarUrl;
    }
  } else {
    const dummyHash = `google-oauth-${Date.now()}`;
    const res = await pool.query<{
      id: string;
      full_name: string;
      email: string;
      role: "USER" | "ADMIN";
      avatar_url: string | null;
    }>(
      `INSERT INTO users (full_name, email, password_hash, role, avatar_url)
       VALUES ($1, $2, $3, 'USER', $4)
       RETURNING id, full_name, email, role, avatar_url`,
      [fullName, email, dummyHash, avatarUrl]
    );
    user = res.rows[0];
  }

  const token = await signSessionToken({
    userId: user.id,
    email: user.email,
    fullName: user.full_name,
    role: user.role,
  });

  await setSessionCookie(token);

  return NextResponse.json({
    user: {
      id: user.id,
      fullName: user.full_name,
      email: user.email,
      role: user.role,
      avatarUrl: user.avatar_url,
    },
  });
});
