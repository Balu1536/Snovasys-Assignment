import { Pool, type PoolClient } from "pg";
import { resolveDatabaseUrl } from "./env";

declare global {
  var __saveslotPool: Pool | undefined;
}

function createPool(): Pool {
  const connectionString = resolveDatabaseUrl();
  return new Pool({
    connectionString,
    max: 20,                       // bumped from 10 to handle concurrent load tests
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 10000,      // kill runaway queries after 10 s
  });
}

export function getPool(): Pool {
  if (!globalThis.__saveslotPool) {
    globalThis.__saveslotPool = createPool();
  }
  return globalThis.__saveslotPool;
}

export const pool: Pool = new Proxy({} as Pool, {
  get(_target, prop) {
    const activePool = getPool();
    const value = Reflect.get(activePool, prop, activePool);
    return typeof value === "function" ? value.bind(activePool) : value;
  },
});

/**
 * Executes work inside an explicit PostgreSQL transaction (BEGIN / COMMIT / ROLLBACK).
 * Always releases the checked-out client in finally.
 */
export async function withTransaction<T>(
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Ignore rollback errors after a connection failure so original error surfaces
    }
    throw err;
  } finally {
    client.release();
  }
}
