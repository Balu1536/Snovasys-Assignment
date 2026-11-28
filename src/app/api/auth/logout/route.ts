import { NextResponse } from "next/server";
import { clearSessionCookie } from "@/lib/auth";
import { withErrorHandler } from "@/lib/api-utils";

export const POST = withErrorHandler(async () => {
  await clearSessionCookie();
  return NextResponse.json({ ok: true });
});
