import { getPool } from "./db";
import { reclaimExpiredHolds } from "@/services/booking-service";

let intervalId: ReturnType<typeof setInterval> | null = null;

const SWEEP_INTERVAL_MS = 15_000;

/**
 * Starts the background sweeper that reclaims expired holds every 15 seconds.
 * Safe to call multiple times — only one interval runs at a time.
 */
export function startSweeper(): void {
  if (intervalId !== null) return;

  intervalId = setInterval(async () => {
    try {
      const client = await getPool().connect();
      try {
        await client.query("BEGIN");
        const count = await reclaimExpiredHolds(client);
        await client.query("COMMIT");
        if (count > 0) {
          console.log(`[sweeper] Reclaimed ${count} expired hold(s).`);
        }
      } catch (err) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // ignore rollback errors
        }
        console.error("[sweeper] Error during sweep:", err);
      } finally {
        client.release();
      }
    } catch (err) {
      console.error("[sweeper] Could not acquire client:", err);
    }
  }, SWEEP_INTERVAL_MS);

  // Allow the Node process to exit even if the interval is still active
  if (intervalId && typeof intervalId === "object" && "unref" in intervalId) {
    intervalId.unref();
  }

  console.log(
    `[sweeper] Started (every ${SWEEP_INTERVAL_MS / 1000}s).`
  );
}

export function stopSweeper(): void {
  if (intervalId !== null) {
    clearInterval(intervalId);
    intervalId = null;
    console.log("[sweeper] Stopped.");
  }
}
