import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { reclaimExpiredHolds } from "@/services/booking-service";
import { withErrorHandler } from "@/lib/api-utils";
import { AuthError } from "@/lib/errors";

export const GET = withErrorHandler(async (req) => {
  // CRON_SECRET is always required. Set it in .env.
  // Without it, any anonymous user could trigger a heavy global lock sweep.
  const cronSecret = process.env.CRON_SECRET;
  const auth = req.headers.get("Authorization");
  if (!cronSecret || auth !== `Bearer ${cronSecret}`) {
    throw new AuthError("Invalid or missing cron secret. Set CRON_SECRET in .env.");
  }

  const client = await getPool().connect();
  let reclaimed = 0;
  try {
    await client.query("BEGIN");
    reclaimed = await reclaimExpiredHolds(client);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  return NextResponse.json({ ok: true, reclaimed });
});
