import fs from "node:fs";
import path from "node:path";

let envLoaded = false;

/**
 * Loads .env.local and .env once for CLI scripts and node:test runners
 * without overwriting variables already set in process.env.
 */
export function loadLocalEnv(): void {
  if (envLoaded) return;
  envLoaded = true;

  const candidates = [".env.local", ".env"];
  for (const file of candidates) {
    const fullPath = path.resolve(process.cwd(), file);
    if (fs.existsSync(fullPath) && typeof process.loadEnvFile === "function") {
      process.loadEnvFile(fullPath);
    }
  }
}

export function resolveDatabaseUrl(preferTest = false): string {
  loadLocalEnv();

  const useTest =
    preferTest ||
    process.env.NODE_ENV === "test" ||
    process.env.SAVESLOT_USE_TEST_DB === "1";

  const url = useTest
    ? process.env.TEST_DATABASE_URL || process.env.DATABASE_URL
    : process.env.DATABASE_URL;

  if (!url) {
    throw new Error(
      useTest
        ? "TEST_DATABASE_URL (or DATABASE_URL) is not configured."
        : "DATABASE_URL is not configured."
    );
  }

  return url;
}
