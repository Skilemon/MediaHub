import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getConfig } from "@/lib/config";
import type { DatabaseConfig } from "@/lib/config/schema";
import * as schema from "./schema";

export class NotInitializedError extends Error {
  constructor() {
    super("系统尚未初始化");
    this.name = "NotInitializedError";
  }
}

let pool: Pool | null = null;
let db: NodePgDatabase<typeof schema> | null = null;

export function buildPoolConfig(cfg: DatabaseConfig) {
  return {
    host: cfg.host,
    port: cfg.port,
    database: cfg.name,
    user: cfg.user,
    password: cfg.password,
    max: cfg.poolMax,
    ssl: cfg.ssl ? { rejectUnauthorized: false } : false,
    application_name: "mediahub",
    connectionTimeoutMillis: 8000,
    idleTimeoutMillis: 30_000,
  };
}

export function getPool(): Pool {
  if (pool) return pool;
  const cfg = getConfig();
  if (!cfg.initialized) throw new NotInitializedError();
  pool = new Pool(buildPoolConfig(cfg.database));
  pool.on("error", (error) => {
    console.error("[db] idle client error", error);
  });
  return pool;
}

export function getDb(): NodePgDatabase<typeof schema> {
  if (db) return db;
  db = drizzle(getPool(), { schema });
  return db;
}

export async function closeDb(): Promise<void> {
  if (pool) {
    const p = pool;
    pool = null;
    db = null;
    await p.end().catch(() => undefined);
  }
}

export function resetDb(): void {
  pool = null;
  db = null;
}

export { schema };
