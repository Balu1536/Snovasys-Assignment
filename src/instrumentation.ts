import { startSweeper } from "@/lib/sweeper";

/**
 * Next.js instrumentation hook — runs once when the server starts.
 * Starts the 15-second background sweeper for hold expiry (G2).
 *
 * On Vercel (serverless), this only stays alive while a function is warm.
 * The /api/cron/sweep endpoint compensates via Vercel Cron.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    startSweeper();
  }
}
