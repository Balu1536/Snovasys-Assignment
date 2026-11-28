import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { reclaimExpiredHolds } from "@/services/booking-service";
import { withErrorHandler } from "@/lib/api-utils";
import { AuthError } from "@/lib/errors";

export const GET = withErrorHandler(async (req) => {
  // Protect the cron endpoint with a bearer token in production
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const auth = req.headers.get("Authorization");
    if (auth !== `Bearer ${cronSecret}`) {
      throw new AuthError("Invalid cron secret.");
    }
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
