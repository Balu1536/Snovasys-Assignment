import { NextRequest, NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { verifyPassword, signSessionToken, setSessionCookie } from "@/lib/auth";
import { withErrorHandler } from "@/lib/api-utils";
import { ValidationError, AuthError } from "@/lib/errors";

export const POST = withErrorHandler(async (req: NextRequest) => {
  const body = await req.json().catch(() => null);
  if (!body) throw new ValidationError("Request body is required.");

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!email) throw new ValidationError("Email is required.");
  if (!password) throw new ValidationError("Password is required.");

  const { rows } = await pool.query<{
    id: string;
    full_name: string;
    email: string;
    password_hash: string;
    role: "USER" | "ADMIN";
    avatar_url: string | null;
  }>(
    "SELECT id, full_name, email, password_hash, role, avatar_url FROM users WHERE email = $1",
    [email]
  );

  if (rows.length === 0) throw new AuthError("Invalid email or password.");

  const user = rows[0];
  const valid = await verifyPassword(password, user.password_hash);
  if (!valid) throw new AuthError("Invalid email or password.");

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
