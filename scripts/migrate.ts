import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { resolveDatabaseUrl } from "../src/lib/env";

export async function runMigrations(connectionString?: string): Promise<string[]> {
  const dbUrl = connectionString ?? resolveDatabaseUrl(process.argv.includes("--test"));
  const pool = new Pool({ connectionString: dbUrl, max: 2 });
  const appliedNow: string[] = [];

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const migrationsDir = path.resolve(process.cwd(), "db", "migrations");
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort((a, b) => a.localeCompare(b));

    const { rows: existingRows } = await pool.query<{ filename: string }>(
      "SELECT filename FROM schema_migrations"
    );
    const applied = new Set(existingRows.map((r) => r.filename));

    for (const filename of files) {
      if (applied.has(filename)) continue;

      const sql = fs.readFileSync(path.join(migrationsDir, filename), "utf8");
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [
          filename,
        ]);
        await client.query("COMMIT");
        appliedNow.push(filename);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }

    return appliedNow;
  } finally {
    await pool.end();
  }
}

const isCliEntry =
  typeof process !== "undefined" &&
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith(path.join("scripts", "migrate.ts"));

if (isCliEntry) {
  runMigrations()
    .then((applied) => {
      if (applied.length === 0) {
        console.log("Migrations up to date.");
      } else {
        console.log(`Applied migrations: ${applied.join(", ")}`);
      }
    })
    .catch((err) => {
      console.error("Migration failed:", err);
      process.exit(1);
    });
}
