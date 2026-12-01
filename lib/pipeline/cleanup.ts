import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { lt } from "drizzle-orm";
import { getConfig, getTmpRoot } from "@/lib/config";
import { getDb } from "@/lib/db";
import { assets } from "@/lib/db/schema";
import { purgeAssets } from "@/lib/assets/purge";
import { removeDir, removeFile } from "@/lib/storage/local";

async function olderThan(path: string, cutoff: number): Promise<boolean> {
  try {
    const info = await stat(path);
    return info.mtimeMs < cutoff;
  } catch {
    return false;
  }
}

async function cleanTmp(): Promise<number> {
  const cfg = getConfig();
  const cutoff = Date.now() - cfg.storage.tmpTtlHours * 3600_000;
  let removed = 0;
  for (const sub of ["uploads", "work"]) {
    const root = join(getTmpRoot(), sub);
    let entries: string[] = [];
    try {
      entries = await readdir(root);
    } catch {
      continue;
    }
    for (const name of entries) {
      const full = join(root, name);
      if (await olderThan(full, cutoff)) {
        await removeDir(full);
        removed += 1;
      }
    }
  }
  return removed;
}

export async function runCleanup(): Promise<{
  tmpRemoved: number;
  assetsRemoved: number;
  blobsRemoved: number;
}> {
  const cfg = getConfig();
  const db = getDb();
  const tmpRemoved = await cleanTmp();

  const cutoff = new Date(
    Date.now() - cfg.storage.trashRetentionDays * 86_400_000,
  );

  const stale = await db
    .select({ id: assets.id })
    .from(assets)
    .where(lt(assets.deletedAt, cutoff))
    .limit(200);

  const { assetsRemoved, blobsRemoved } = await purgeAssets(
    stale.map((asset) => asset.id),
  );

  return { tmpRemoved, assetsRemoved, blobsRemoved };
}

export async function cleanupOrphanFiles(): Promise<void> {
  await removeFile(join(getTmpRoot(), "orphan-check")).catch(() => undefined);
}
