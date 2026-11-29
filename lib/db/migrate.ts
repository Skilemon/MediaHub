import { migrate } from "drizzle-orm/node-postgres/migrator";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import type { DatabaseConfig } from "@/lib/config/schema";
import { buildPoolConfig } from "./index";

const POST_MIGRATION_SQL = `
CREATE UNIQUE INDEX IF NOT EXISTS org_sibling_uniq
  ON organizations (parent_id, lower(name)) WHERE parent_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS org_root_name_uniq
  ON organizations (lower(name)) WHERE parent_id IS NULL;
CREATE INDEX IF NOT EXISTS org_path_pattern_idx
  ON organizations (path text_pattern_ops);
CREATE INDEX IF NOT EXISTS blobs_embedding_idx
  ON blobs USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS blobs_tags_idx
  ON blobs USING gin (ai_tags);
CREATE INDEX IF NOT EXISTS blobs_search_trgm_idx
  ON blobs USING gin (search_text gin_trgm_ops);
CREATE INDEX IF NOT EXISTS assets_org_time_idx
  ON assets (org_id, uploaded_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS assets_uploader_time_idx
  ON assets (uploader_id, uploaded_at DESC) WHERE deleted_at IS NULL;
`;

export async function runMigrations(
  database: DatabaseConfig,
  migrationsFolder = "./drizzle",
): Promise<void> {
  const pool = new Pool(buildPoolConfig({ ...database, poolMax: 1 }));
  try {
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder });
    await pool.query(POST_MIGRATION_SQL);
  } finally {
    await pool.end().catch(() => undefined);
  }
}
