import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { effectivePermissions } from "@/lib/auth/permissions";
import {
  getAssetBundle,
  softDeleteAsset,
  updateAsset,
} from "@/lib/assets/service";
import { getDb } from "@/lib/db";
import { jobs } from "@/lib/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi<{ id: string }>(async (_req, ctx) => {
  const auth = await requireAuth();
  const { id } = await ctx.params;
  const { asset, blob, uploaderName, orgName } = await getAssetBundle(auth, id);

  const [job] = await getDb()
    .select()
    .from(jobs)
    .where(eq(jobs.blobId, blob.id))
    .orderBy(desc(jobs.createdAt))
    .limit(1);

  const permissions = effectivePermissions(auth.user);
  const isOwner = asset.uploaderId === auth.user.id;

  return ok({
    id: asset.id,
    kind: asset.kind,
    originalName: asset.originalName,
    status: blob.status,
    progress: blob.status === "ready" ? 100 : (job?.progress ?? 0),
    mime: blob.mime,
    size: blob.size,
    width: blob.width,
    height: blob.height,
    duration: blob.duration,
    visibility: asset.visibility,
    uploadedAt: asset.uploadedAt.toISOString(),
    capturedAt: asset.capturedAt?.toISOString() ?? null,
    uploader: { id: asset.uploaderId, displayName: uploaderName },
    org: { id: asset.orgId, name: orgName },
    ai: {
      title: blob.aiTitle,
      summary: blob.aiSummary,
      category: blob.aiCategory,
      tags: blob.aiTags ?? [],
      meta: blob.aiMeta ?? {},
    },
    urls: {
      original: blob.storageKey ? `/api/assets/${asset.id}/file?variant=original` : null,
      display: blob.displayKey ? `/api/assets/${asset.id}/file?variant=display` : null,
      thumb: blob.thumbKey ? `/api/assets/${asset.id}/file?variant=thumb` : null,
      poster: blob.posterKey ? `/api/assets/${asset.id}/file?variant=poster` : null,
      proxy: blob.proxyKey ? `/api/assets/${asset.id}/file?variant=proxy` : null,
    },
    job: job
      ? {
          id: job.id,
          status: job.status,
          stage: job.stage,
          progress: job.progress,
          error: job.error,
        }
      : null,
    canEdit: auth.isAdmin || (isOwner && permissions.canRenameAsset),
    canDelete: auth.isAdmin || (isOwner && permissions.canDeleteOwnAsset),
  });
});

const patchSchema = z.object({
  aiTitle: z.string().trim().max(120).optional(),
  aiSummary: z.string().trim().max(4000).optional(),
  aiTags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  visibility: z.enum(["org", "private"]).optional(),
});

export const PATCH = withApi<{ id: string }>(async (req, ctx) => {
  const auth = await requireAuth();
  const { id } = await ctx.params;
  const input = patchSchema.parse(await req.json().catch(() => null));
  return ok(await updateAsset(auth, id, input));
});

export const DELETE = withApi<{ id: string }>(async (_req, ctx) => {
  const auth = await requireAuth();
  const { id } = await ctx.params;
  return ok(await softDeleteAsset(auth, id));
});
