import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  sql,
} from "drizzle-orm";
import { AppError, ErrorCodes } from "@/lib/api/errors";
import type { AuthContext } from "@/lib/auth/session";
import { getConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { assets, blobs, organizations, users } from "@/lib/db/schema";
import { purgeAssets } from "./purge";

export type TrashItem = {
  id: string;
  originalName: string;
  kind: "image" | "video";
  size: number;
  deletedAt: string;
  daysLeft: number;
  uploader: { id: string; displayName: string };
  org: { id: string; name: string };
  thumbUrl: string | null;
  posterUrl: string | null;
};

export type TrashPage = {
  items: TrashItem[];
  total: number;
  totalSize: number;
  page: number;
  pageSize: number;
  retentionDays: number;
};

function requireAdmin(ctx: AuthContext): void {
  if (!ctx.isAdmin) {
    throw new AppError(ErrorCodes.FORBIDDEN, "仅系统管理员可操作回收站");
  }
}

/** Whole days left before the cleanup job purges the asset; 0 means expired. */
export function daysLeft(
  deletedAt: Date,
  retentionDays: number,
  now = Date.now(),
): number {
  const elapsed = now - deletedAt.getTime();
  const total = retentionDays * 86_400_000;
  return Math.max(0, Math.ceil((total - elapsed) / 86_400_000));
}

/** An asset is only restorable while it is still inside the retention window. */
export function isExpired(
  deletedAt: Date,
  retentionDays: number,
  now = Date.now(),
): boolean {
  return now - deletedAt.getTime() > retentionDays * 86_400_000;
}

export async function listTrash(
  ctx: AuthContext,
  params: { page: number; pageSize: number },
): Promise<TrashPage> {
  requireAdmin(ctx);
  const db = getDb();
  const retentionDays = getConfig().storage.trashRetentionDays;
  const where = isNotNull(assets.deletedAt);

  const [rows, [agg]] = await Promise.all([
    db
      .select({
        asset: assets,
        blob: blobs,
        uploaderName: users.displayName,
        orgName: organizations.name,
      })
      .from(assets)
      .innerJoin(blobs, eq(assets.blobId, blobs.id))
      .innerJoin(users, eq(assets.uploaderId, users.id))
      .innerJoin(organizations, eq(assets.orgId, organizations.id))
      .where(where)
      .orderBy(desc(assets.deletedAt))
      .limit(params.pageSize)
      .offset((params.page - 1) * params.pageSize),
    db
      .select({
        total: count(),
        size: sql<number>`coalesce(sum(${blobs.size}), 0)::bigint`,
      })
      .from(assets)
      .innerJoin(blobs, eq(assets.blobId, blobs.id))
      .where(where),
  ]);

  const items: TrashItem[] = rows.map((row) => {
    const deletedAt = row.asset.deletedAt as Date;
    return {
      id: row.asset.id,
      originalName: row.asset.originalName,
      kind: row.asset.kind,
      size: row.blob.size,
      deletedAt: deletedAt.toISOString(),
      daysLeft: daysLeft(deletedAt, retentionDays),
      uploader: { id: row.asset.uploaderId, displayName: row.uploaderName },
      org: { id: row.asset.orgId, name: row.orgName },
      thumbUrl: row.blob.thumbKey
        ? `/api/assets/${row.asset.id}/file?variant=thumb`
        : null,
      posterUrl: row.blob.posterKey
        ? `/api/assets/${row.asset.id}/file?variant=poster`
        : null,
    };
  });

  return {
    items,
    total: Number(agg?.total ?? 0),
    totalSize: Number(agg?.size ?? 0),
    page: params.page,
    pageSize: params.pageSize,
    retentionDays,
  };
}

export async function restoreAssets(
  ctx: AuthContext,
  assetIds: string[],
): Promise<{ restored: number; skipped: number }> {
  requireAdmin(ctx);
  if (assetIds.length === 0) return { restored: 0, skipped: 0 };

  const db = getDb();
  const retentionDays = getConfig().storage.trashRetentionDays;
  const now = Date.now();

  const rows = await db
    .select({
      id: assets.id,
      blobId: assets.blobId,
      deletedAt: assets.deletedAt,
    })
    .from(assets)
    .where(and(inArray(assets.id, assetIds), isNotNull(assets.deletedAt)));

  const restorable = rows.filter(
    (row) => row.deletedAt && !isExpired(row.deletedAt, retentionDays, now),
  );
  if (restorable.length === 0) {
    throw new AppError(
      ErrorCodes.BAD_REQUEST,
      "所选媒体均已超过保留期，无法恢复",
    );
  }

  const ids = restorable.map((row) => row.id);
  await db.update(assets).set({ deletedAt: null }).where(inArray(assets.id, ids));

  // A blob deleted mid-analysis keeps its status, but its job is gone, so it
  // would sit at "分析中" forever. Mark those as failed so they can be re-run.
  const blobIds = [...new Set(restorable.map((row) => row.blobId))];
  await db
    .update(blobs)
    .set({ status: "failed", updatedAt: new Date() })
    .where(
      and(
        inArray(blobs.id, blobIds),
        inArray(blobs.status, ["queued", "processing"]),
      ),
    );

  return { restored: ids.length, skipped: assetIds.length - ids.length };
}

export async function purgeTrash(
  ctx: AuthContext,
  assetIds: string[],
): Promise<{ assetsRemoved: number; blobsRemoved: number }> {
  requireAdmin(ctx);
  if (assetIds.length === 0) return { assetsRemoved: 0, blobsRemoved: 0 };

  // Only assets that are already in the trash may be purged: a stray id must
  // never be able to destroy a live asset.
  const rows = await getDb()
    .select({ id: assets.id })
    .from(assets)
    .where(and(inArray(assets.id, assetIds), isNotNull(assets.deletedAt)));

  return purgeAssets(rows.map((row) => row.id));
}

export async function emptyTrash(
  ctx: AuthContext,
): Promise<{ assetsRemoved: number; blobsRemoved: number; assets: number }> {
  requireAdmin(ctx);
  const db = getDb();

  const rows = await db
    .select({ id: assets.id })
    .from(assets)
    .where(isNotNull(assets.deletedAt));

  const totals = { assetsRemoved: 0, blobsRemoved: 0, assets: rows.length };
  for (let i = 0; i < rows.length; i += 50) {
    const chunk = rows.slice(i, i + 50).map((row) => row.id);
    const result = await purgeAssets(chunk);
    totals.assetsRemoved += result.assetsRemoved;
    totals.blobsRemoved += result.blobsRemoved;
  }
  return totals;
}
