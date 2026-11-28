import { NextRequest, NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { requireUser, signSessionToken, setSessionCookie } from "@/lib/auth";
import { withErrorHandler } from "@/lib/api-utils";
import { ValidationError } from "@/lib/errors";

export const PATCH = withErrorHandler(async (req: NextRequest) => {
  const user = await requireUser();
  const body = await req.json().catch(() => null);
  if (!body) throw new ValidationError("Request body is required.");

  const fullName =
    typeof body.fullName === "string" ? body.fullName.trim() : undefined;
  const avatarUrl =
    typeof body.avatarUrl === "string"
      ? body.avatarUrl.trim()
      : body.avatarUrl === null
      ? null
      : undefined;

  if (fullName !== undefined && fullName.length === 0) {
    throw new ValidationError("Full name cannot be empty.");
  }

  // Update in DB
  const { rows } = await pool.query<{
    id: string;
    full_name: string;
    email: string;
    role: "USER" | "ADMIN";
    avatar_url: string | null;
  }>(
    `UPDATE users
     SET full_name = COALESCE($1, full_name),
         avatar_url = CASE WHEN $2::boolean THEN $3 ELSE avatar_url END
     WHERE id = $4
     RETURNING id, full_name, email, role, avatar_url`,
    [
      fullName ?? null,
      avatarUrl !== undefined,
      avatarUrl ?? null,
      user.userId,
    ]
  );

  const updated = rows[0];

  // Refresh cookie session token
  const token = await signSessionToken({
    userId: updated.id,
    email: updated.email,
    fullName: updated.full_name,
    role: updated.role,
    avatarUrl: updated.avatar_url,
  });

  await setSessionCookie(token);

  return NextResponse.json({
    user: {
      id: updated.id,
      fullName: updated.full_name,
      email: updated.email,
      role: updated.role,
      avatarUrl: updated.avatar_url,
    },
  });
});
