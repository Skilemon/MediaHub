import { randomUUID } from "node:crypto";
import {
  and,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { AppError, ErrorCodes } from "@/lib/api/errors";
import { effectivePermissions } from "@/lib/auth/permissions";
import { isInSubtree, type AuthContext } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import {
  assets,
  blobs,
  jobs,
  organizations,
  users,
  type Asset,
  type Blob,
} from "@/lib/db/schema";
import { enqueueAnalysis } from "@/lib/queue";

export type AssetListItem = {
  id: string;
  kind: "image" | "video";
  originalName: string;
  status: string;
  progress: number;
  width: number | null;
  height: number | null;
  duration: number | null;
  size: number;
  aiTitle: string | null;
  aiTags: string[];
  uploader: { id: string; displayName: string };
  uploadedAt: string;
  capturedAt: string | null;
  thumbUrl: string | null;
  posterUrl: string | null;
};

function scopeCondition(ctx: AuthContext): SQL | undefined {
  if (ctx.isAdmin) return undefined;
  const subquery = getDb()
    .select({ id: organizations.id })
    .from(organizations)
    .where(sql`${organizations.path} like ${`${ctx.org.path}%`}`);
  return inArray(assets.orgId, subquery);
}

function visibilityCondition(ctx: AuthContext): SQL | undefined {
  if (ctx.isAdmin) return undefined;
  return or(
    eq(assets.visibility, "org"),
    eq(assets.uploaderId, ctx.user.id),
  );
}

function baseConditions(ctx: AuthContext, extra: SQL[] = []): SQL | undefined {
  const conditions: SQL[] = [
    isNull(assets.deletedAt),
    ...extra,
  ];
  const scope = scopeCondition(ctx);
  if (scope) conditions.push(scope);
  const visibility = visibilityCondition(ctx);
  if (visibility) conditions.push(visibility);
  return and(...conditions);
}

export async function listAssets(
  ctx: AuthContext,
  params: {
    page: number;
    pageSize: number;
    kind?: "image" | "video";
    uploaderId?: string;
    orgId?: string;
    from?: string;
    to?: string;
    q?: string;
  },
) {
  const db = getDb();
  const extra: SQL[] = [];
  if (params.kind) extra.push(eq(assets.kind, params.kind));
  if (params.orgId) {
    const [org] = await getDb()
      .select({ id: organizations.id, path: organizations.path })
      .from(organizations)
      .where(eq(organizations.id, params.orgId))
      .limit(1);
    if (!org) throw new AppError(ErrorCodes.NOT_FOUND, "组织不存在");
    if (!isInSubtree(ctx, org.path)) {
      throw new AppError(ErrorCodes.ORG_LEVEL, "无权查看该组织");
    }
    extra.push(eq(assets.orgId, org.id));
  }
  if (params.uploaderId) extra.push(eq(assets.uploaderId, params.uploaderId));
  if (params.from) extra.push(gte(assets.uploadedAt, new Date(params.from)));
  if (params.to) extra.push(lte(assets.uploadedAt, new Date(params.to)));
  if (params.q) {
    extra.push(
      or(
        ilike(blobs.aiTitle, `%${params.q}%`),
        ilike(blobs.aiSummary, `%${params.q}%`),
        sql`array_to_string(${blobs.aiTags}, ' ') ilike ${`%${params.q}%`}`,
      )!,
    );
  }

  const where = baseConditions(ctx, extra);
  const offset = (params.page - 1) * params.pageSize;

  const rows = await db
    .select({
      asset: assets,
      blob: blobs,
      uploaderName: users.displayName,
    })
    .from(assets)
    .innerJoin(blobs, eq(assets.blobId, blobs.id))
    .innerJoin(users, eq(assets.uploaderId, users.id))
    .where(where)
    .orderBy(desc(assets.uploadedAt))
    .limit(params.pageSize)
    .offset(offset);

  const [{ value: total }] = await db
    .select({ value: count() })
    .from(assets)
    .innerJoin(blobs, eq(assets.blobId, blobs.id))
    .where(where);

  const blobIds = rows.map((row) => row.blob.id);
  const progressByBlob = new Map<string, { status: string; progress: number }>();
  if (blobIds.length > 0) {
    const jobRows = await db
      .select({
        blobId: jobs.blobId,
        status: jobs.status,
        progress: jobs.progress,
        createdAt: jobs.createdAt,
      })
      .from(jobs)
      .where(inArray(jobs.blobId, blobIds))
      .orderBy(desc(jobs.createdAt));
    for (const job of jobRows) {
      if (!progressByBlob.has(job.blobId)) {
        progressByBlob.set(job.blobId, {
          status: job.status,
          progress: job.progress,
        });
      }
    }
  }

  const items: AssetListItem[] = rows.map((row) => {
    const job = progressByBlob.get(row.blob.id);
    const status =
      row.blob.status === "queued" || row.blob.status === "processing"
        ? job?.status === "failed"
          ? "failed"
          : row.blob.status
        : row.blob.status;
    return {
      id: row.asset.id,
      kind: row.asset.kind,
      originalName: row.asset.originalName,
      status,
      progress: row.blob.status === "ready" ? 100 : (job?.progress ?? 0),
      width: row.blob.width,
      height: row.blob.height,
      duration: row.blob.duration,
      size: row.blob.size,
      aiTitle: row.blob.aiTitle,
      aiTags: row.blob.aiTags ?? [],
      uploader: { id: row.asset.uploaderId, displayName: row.uploaderName },
      uploadedAt: row.asset.uploadedAt.toISOString(),
      capturedAt: row.asset.capturedAt?.toISOString() ?? null,
      thumbUrl: row.blob.thumbKey ? `/api/assets/${row.asset.id}/file?variant=thumb` : null,
      posterUrl: row.blob.posterKey
        ? `/api/assets/${row.asset.id}/file?variant=poster`
        : null,
    };
  });

  return { items, total: Number(total), page: params.page, pageSize: params.pageSize };
}

export async function getAssetBundle(
  ctx: AuthContext,
  assetId: string,
  options: { includeDeleted?: boolean } = {},
): Promise<{ asset: Asset; blob: Blob; uploaderName: string; orgName: string }> {
  const db = getDb();
  // Admins may reach soft-deleted assets so the trash view can render their
  // thumbnails; everyone else is limited to live assets.
  const allowDeleted = options.includeDeleted === true && ctx.isAdmin;
  const [row] = await db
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
    .where(
      allowDeleted
        ? eq(assets.id, assetId)
        : and(eq(assets.id, assetId), isNull(assets.deletedAt)),
    )
    .limit(1);

  if (!row) throw new AppError(ErrorCodes.NOT_FOUND, "资产不存在");

  const scope = scopeCondition(ctx);
  if (scope) {
    const [visible] = await db
      .select({ id: assets.id })
      .from(assets)
      .where(and(eq(assets.id, assetId), scope))
      .limit(1);
    if (!visible) throw new AppError(ErrorCodes.FORBIDDEN, "无权访问该资产");
  }
  if (
    !ctx.isAdmin &&
    row.asset.visibility === "private" &&
    row.asset.uploaderId !== ctx.user.id
  ) {
    throw new AppError(ErrorCodes.FORBIDDEN, "该资产为私有");
  }

  return row;
}

export async function updateAsset(
  ctx: AuthContext,
  assetId: string,
  input: {
    aiTitle?: string;
    aiSummary?: string;
    aiTags?: string[];
    visibility?: "org" | "private";
  },
) {
  const { asset } = await getAssetBundle(ctx, assetId);
  const permissions = effectivePermissions(ctx.user);
  const isOwner = asset.uploaderId === ctx.user.id;
  if (!ctx.isAdmin && !(isOwner && permissions.canRenameAsset)) {
    throw new AppError(ErrorCodes.FORBIDDEN, "没有编辑该资产的权限");
  }

  const blobPatch = {
    ...(input.aiTitle !== undefined ? { aiTitle: input.aiTitle } : {}),
    ...(input.aiSummary !== undefined ? { aiSummary: input.aiSummary } : {}),
    ...(input.aiTags !== undefined
      ? { aiTags: input.aiTags.filter(Boolean).slice(0, 12) }
      : {}),
    updatedAt: new Date(),
  };
  if (Object.keys(blobPatch).length > 1) {
    await getDb()
      .update(blobs)
      .set(blobPatch)
      .where(eq(blobs.id, asset.blobId));
  }
  if (input.visibility !== undefined) {
    await getDb()
      .update(assets)
      .set({ visibility: input.visibility })
      .where(eq(assets.id, assetId));
  }
  return { ok: true };
}

export async function softDeleteAsset(ctx: AuthContext, assetId: string) {
  const { asset } = await getAssetBundle(ctx, assetId);
  const permissions = effectivePermissions(ctx.user);
  const isOwner = asset.uploaderId === ctx.user.id;
  if (!ctx.isAdmin && !(isOwner && permissions.canDeleteOwnAsset)) {
    throw new AppError(ErrorCodes.FORBIDDEN, "没有删除该资产的权限");
  }
  await getDb()
    .update(assets)
    .set({ deletedAt: new Date() })
    .where(eq(assets.id, assetId));
  return { ok: true };
}

export async function reanalyzeAsset(ctx: AuthContext, assetId: string) {
  const { asset, blob } = await getAssetBundle(ctx, assetId);
  const permissions = effectivePermissions(ctx.user);
  const isOwner = asset.uploaderId === ctx.user.id;
  if (
    !ctx.isAdmin &&
    !(isOwner && (permissions.canRenameAsset || permissions.canUpload))
  ) {
    throw new AppError(ErrorCodes.FORBIDDEN, "没有重新分析的权限");
  }

  const jobId = randomUUID();
  await getDb().transaction(async (tx) => {
    await tx
      .update(blobs)
      .set({ status: "queued", updatedAt: new Date() })
      .where(eq(blobs.id, blob.id));
    await tx.insert(jobs).values({
      id: jobId,
      blobId: blob.id,
      orgId: blob.orgId,
      stage: "queued",
      status: "pending",
    });
  });

  await enqueueAnalysis(blob.id, jobId).catch((error) => {
    console.error("[assets] enqueue failed", error);
  });
  return { jobId };
}

export async function getStats(ctx: AuthContext) {
  const db = getDb();
  const scope = scopeCondition(ctx);
  const where = and(isNull(assets.deletedAt), scope);

  const [agg] = await db
    .select({
      total: count(),
      size: sql<number>`coalesce(sum(${blobs.size}), 0)::bigint`,
      images: sql<number>`count(*) filter (where ${assets.kind} = 'image')::int`,
      videos: sql<number>`count(*) filter (where ${assets.kind} = 'video')::int`,
    })
    .from(assets)
    .innerJoin(blobs, eq(assets.blobId, blobs.id))
    .where(where);

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const [today] = await db
    .select({ value: count() })
    .from(assets)
    .where(and(where, gte(assets.uploadedAt, startOfDay)));

  const [processing] = await db
    .select({ value: count() })
    .from(assets)
    .innerJoin(blobs, eq(assets.blobId, blobs.id))
    .where(
      and(
        where,
        inArray(blobs.status, ["queued", "processing"]),
      ),
    );

  const [failed] = await db
    .select({ value: count() })
    .from(assets)
    .innerJoin(blobs, eq(assets.blobId, blobs.id))
    .where(and(where, eq(blobs.status, "failed")));

  return {
    assetCount: Number(agg?.total ?? 0),
    storageUsed: Number(agg?.size ?? 0),
    byKind: {
      image: Number(agg?.images ?? 0),
      video: Number(agg?.videos ?? 0),
    },
    todayUploads: Number(today?.value ?? 0),
    processingCount: Number(processing?.value ?? 0),
    failedCount: Number(failed?.value ?? 0),
  };
}
