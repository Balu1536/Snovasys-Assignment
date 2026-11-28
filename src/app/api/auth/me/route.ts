import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { pool } from "@/lib/db";
import { withErrorHandler } from "@/lib/api-utils";

export const GET = withErrorHandler(async () => {
  const session = await getCurrentUser();
  if (!session) {
    return NextResponse.json({ user: null });
  }

  const { rows } = await pool.query<{
    id: string;
    full_name: string;
    email: string;
    role: "USER" | "ADMIN";
    avatar_url: string | null;
  }>(
    "SELECT id, full_name, email, role, avatar_url FROM users WHERE id = $1",
    [session.userId]
  );

  if (rows.length === 0) {
    return NextResponse.json({ user: null });
  }

  const user = rows[0];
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
