import { NextRequest, NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { signSessionToken, setSessionCookie, hashPassword } from "@/lib/auth";
import { withErrorHandler } from "@/lib/api-utils";

const DEFAULT_GOOGLE_USER = {
  fullName: "Priya Sharma",
  email: "priya.sharma@example.in",
  avatarUrl:
    "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=150&auto=format&fit=crop&q=80",
};

export const POST = withErrorHandler(async (req: NextRequest) => {
  const body = await req.json().catch(() => null);

  const email =
    typeof body?.email === "string" && body.email.includes("@")
      ? body.email.trim().toLowerCase()
      : DEFAULT_GOOGLE_USER.email;

  const fullName =
    typeof body?.fullName === "string" && body.fullName.trim().length > 0
      ? body.fullName.trim()
      : DEFAULT_GOOGLE_USER.fullName;

  const avatarUrl =
    typeof body?.avatarUrl === "string" && body.avatarUrl.trim().length > 0
      ? body.avatarUrl.trim()
      : DEFAULT_GOOGLE_USER.avatarUrl;

  // Insert or fetch existing user
  const existing = await pool.query<{
    id: string;
    full_name: string;
    email: string;
    role: "USER" | "ADMIN";
    avatar_url: string | null;
  }>("SELECT id, full_name, email, role, avatar_url FROM users WHERE email = $1", [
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
    user = existing.rows[0];
    // Update avatar if provided
    if (avatarUrl && !user.avatar_url) {
      await pool.query("UPDATE users SET avatar_url = $1 WHERE id = $2", [
        avatarUrl,
        user.id,
      ]);
      user.avatar_url = avatarUrl;
    }
  } else {
    const dummyHash = await hashPassword(`google-oauth-${Date.now()}`);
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
    avatarUrl: user.avatar_url,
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
