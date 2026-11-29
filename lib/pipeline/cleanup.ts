import { readdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { eq, lt, sql } from "drizzle-orm";
import { getConfig, getTmpRoot } from "@/lib/config";
import { getDb } from "@/lib/db";
import { assets, blobs } from "@/lib/db/schema";
import { mediaAbs, removeDir, removeFile } from "@/lib/storage/local";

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
    .select({ id: assets.id, blobId: assets.blobId })
    .from(assets)
    .where(lt(assets.deletedAt, cutoff))
    .limit(200);

  let assetsRemoved = 0;
  let blobsRemoved = 0;

  for (const asset of stale) {
    await db.delete(assets).where(eq(assets.id, asset.id));
    assetsRemoved += 1;

    const remaining = await db
      .select({ value: sql<number>`count(*)::int` })
      .from(assets)
      .where(eq(assets.blobId, asset.blobId));
    if (Number(remaining[0]?.value ?? 0) > 0) continue;

    const [blob] = await db
      .select()
      .from(blobs)
      .where(eq(blobs.id, asset.blobId))
      .limit(1);
    if (!blob) continue;

    await db.delete(blobs).where(eq(blobs.id, blob.id));
    blobsRemoved += 1;

    if (blob.storageKey) {
      await removeDir(dirname(mediaAbs(blob.storageKey))).catch(() => undefined);
    }
  }

  return { tmpRemoved, assetsRemoved, blobsRemoved };
}

export async function cleanupOrphanFiles(): Promise<void> {
  await removeFile(join(getTmpRoot(), "orphan-check")).catch(() => undefined);
}
