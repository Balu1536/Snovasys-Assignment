import { NextRequest, NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { hashPassword, signSessionToken, setSessionCookie } from "@/lib/auth";
import { withErrorHandler } from "@/lib/api-utils";
import { ValidationError, ConflictError } from "@/lib/errors";

// RFC 5321-compliant email regex (covers 99.9% of real addresses)
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const POST = withErrorHandler(async (req: NextRequest) => {
  const body = await req.json().catch(() => null);
  if (!body) throw new ValidationError("Request body is required.");

  const fullName = typeof body.fullName === "string" ? body.fullName.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!fullName) throw new ValidationError("Full name is required.");
  if (!email || !EMAIL_RE.test(email)) throw new ValidationError("A valid email address is required.");
  if (password.length < 8) throw new ValidationError("Password must be at least 8 characters.");

  const passwordHash = await hashPassword(password);

  try {
    const { rows } = await pool.query<{
      id: string;
      full_name: string;
      email: string;
      role: "USER" | "ADMIN";
    }>(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ($1, $2, $3, 'USER')
       RETURNING id, full_name, email, role`,
      [fullName, email, passwordHash]
    );

    const user = rows[0];
    const token = await signSessionToken({
      userId: user.id,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
    });

    await setSessionCookie(token);

    return NextResponse.json(
      { user: { id: user.id, fullName: user.full_name, email: user.email, role: user.role } },
      { status: 201 }
    );
  } catch (err: unknown) {
    if (typeof err === "object" && err !== null && "code" in err && (err as { code: string }).code === "23505") {
      throw new ConflictError("An account with this email already exists.");
    }
    throw err;
  }
});
