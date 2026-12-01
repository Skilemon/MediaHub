import { dirname } from "node:path";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { assets, blobs } from "@/lib/db/schema";
import { mediaAbs, removeDir } from "@/lib/storage/local";

/**
 * Permanently remove assets. A blob (and its files on disk) is only removed
 * once no asset references it any more, since blobs are de-duplicated by
 * sha256 and may be shared across uploads.
 */
export async function purgeAssets(
  assetIds: string[],
): Promise<{ assetsRemoved: number; blobsRemoved: number }> {
  const db = getDb();
  let assetsRemoved = 0;
  let blobsRemoved = 0;

  for (const assetId of assetIds) {
    const [asset] = await db
      .select({ id: assets.id, blobId: assets.blobId })
      .from(assets)
      .where(eq(assets.id, assetId))
      .limit(1);
    if (!asset) continue;

    await db.delete(assets).where(eq(assets.id, asset.id));
    assetsRemoved += 1;

    const [remaining] = await db
      .select({ value: sql<number>`count(*)::int` })
      .from(assets)
      .where(eq(assets.blobId, asset.blobId));
    if (Number(remaining?.value ?? 0) > 0) continue;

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

  return { assetsRemoved, blobsRemoved };
}
