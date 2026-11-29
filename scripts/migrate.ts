import { loadEnvFiles } from "@/lib/env";

loadEnvFiles();

import { getConfig } from "@/lib/config";
import type { DatabaseConfig } from "@/lib/config/schema";
import { runMigrations } from "@/lib/db/migrate";

function parseDatabaseUrl(raw: string): DatabaseConfig {
  const url = new URL(raw);
  const sslMode = url.searchParams.get("sslmode");
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 5432,
    name: url.pathname.replace(/^\//, "") || "postgres",
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ssl: sslMode === "require" || sslMode === "verify-full",
    poolMax: 5,
  };
}

async function main() {
  const url = process.env.DATABASE_URL;
  const database: DatabaseConfig = url
    ? parseDatabaseUrl(url)
    : (() => {
        const cfg = getConfig();
        if (!cfg.initialized) {
          throw new Error(
            "系统尚未初始化，且未提供 DATABASE_URL。请先完成 /setup 或设置 DATABASE_URL。",
          );
        }
        return cfg.database;
      })();

  console.log(
    `[migrate] ${database.host}:${database.port}/${database.name}`,
  );
  await runMigrations(database, process.env.MIGRATIONS_DIR || "./drizzle");
  console.log("[migrate] done");
}

main().catch((error) => {
  console.error("[migrate] failed:", error);
  process.exit(1);
});
