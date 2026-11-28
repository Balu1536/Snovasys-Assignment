/**
 * Next.js instrumentation hook — runs once when the server starts.
 * Dynamically imports sweeper only in the Node.js runtime so Edge
 * compilation never bundles `pg` or Node built-ins like `fs`.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startSweeper } = await import("@/lib/sweeper");
    startSweeper();
  }
}
