import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { AppError, ErrorCodes } from "@/lib/api/errors";
import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { getConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { assets, blobs, jobs } from "@/lib/db/schema";
import { extensionOf, mimeFromExtension } from "@/lib/media/kind";
import { enqueueAnalysis } from "@/lib/queue";
import { buildOriginalKey, fileSize, mediaAbs, moveFile, removeFile } from "@/lib/storage/local";
import { cleanupUpload, mergeUpload, readUpload } from "@/lib/storage/uploads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ uploadId: z.string().uuid() });

export const POST = withApi(async (req) => {
  const ctx = await requireAuth();
  const body = schema.parse(await req.json().catch(() => null));
  const meta = await readUpload(body.uploadId);

  if (meta.userId !== ctx.user.id) {
    throw new AppError(ErrorCodes.FORBIDDEN, "无权操作该上传");
  }
  if (meta.uploadedChunks.length !== meta.totalChunks) {
    throw new AppError(
      ErrorCodes.CHUNK_MISSING,
      `分片不完整（${meta.uploadedChunks.length}/${meta.totalChunks}）`,
    );
  }

  const { path: merged, sha256 } = await mergeUpload(meta);
  let committed = false;

  try {
    const size = await fileSize(merged);
    const cfg = getConfig();
    const max =
      meta.kind === "image" ? cfg.upload.maxImageSize : cfg.upload.maxVideoSize;
    if (size <= 0 || size > max) {
      throw new AppError(ErrorCodes.FILE_LIMIT, "文件大小超出限制");
    }

    const { fileTypeFromFile } = await import("file-type");
    const sniffed = await fileTypeFromFile(merged).catch(() => undefined);
    if (sniffed) {
      const sniffedKind = sniffed.mime.startsWith("video/")
        ? "video"
        : sniffed.mime.startsWith("image/")
          ? "image"
          : null;
      if (sniffedKind && sniffedKind !== meta.kind) {
        throw new AppError(ErrorCodes.UNSUPPORTED_TYPE, "文件内容与扩展名不符");
      }
      if (!sniffedKind && meta.kind === "image") {
        // e.g. RAW containers that file-type cannot identify; keep extension verdict.
      }
    }
    const mime =
      sniffed?.mime ?? mimeFromExtension(extensionOf(`x${meta.ext}`));

    const db = getDb();
    const [existing] = await db
      .select()
      .from(blobs)
      .where(and(eq(blobs.orgId, meta.orgId), eq(blobs.sha256, sha256)))
      .limit(1);

    const now = new Date();
    const assetId = randomUUID();

    if (existing) {
      let jobId: string | null = null;
      let status = existing.status;

      if (existing.status === "failed") {
        jobId = randomUUID();
        status = "queued";
        await db.transaction(async (tx) => {
          await tx
            .update(blobs)
            .set({ status: "queued", updatedAt: now })
            .where(eq(blobs.id, existing.id));
          await tx.insert(assets).values({
            id: assetId,
            orgId: meta.orgId,
            uploaderId: ctx.user.id,
            blobId: existing.id,
            originalName: meta.fileName,
            kind: meta.kind,
            visibility: "org",
          });
          await tx.insert(jobs).values({
            id: jobId!,
            blobId: existing.id,
            orgId: meta.orgId,
            stage: "queued",
            status: "pending",
          });
        });
      } else {
        await db.insert(assets).values({
          id: assetId,
          orgId: meta.orgId,
          uploaderId: ctx.user.id,
          blobId: existing.id,
          originalName: meta.fileName,
          kind: meta.kind,
          visibility: "org",
        });
        if (existing.status !== "ready") {
          const [latest] = await db
            .select({ id: jobs.id })
            .from(jobs)
            .where(eq(jobs.blobId, existing.id))
            .orderBy(desc(jobs.createdAt))
            .limit(1);
          jobId = latest?.id ?? null;
        }
      }

      committed = true;
      await cleanupUpload(body.uploadId);
      if (jobId && status === "queued") {
        await enqueueAnalysis(existing.id, jobId).catch((error) => {
          console.error("[upload] enqueue failed", error);
        });
      }

      return ok({
        assetId,
        blobId: existing.id,
        status,
        deduped: true,
        jobId,
      });
    }

    const blobId = randomUUID();
    const jobId = randomUUID();
    const originalKey = buildOriginalKey(meta.orgId, blobId, meta.ext, now);
    await moveFile(merged, mediaAbs(originalKey));

    try {
      await db.transaction(async (tx) => {
        await tx.insert(blobs).values({
          id: blobId,
          orgId: meta.orgId,
          sha256,
          kind: meta.kind,
          mime,
          size,
          storageKey: originalKey,
          status: "queued",
        });
        await tx.insert(assets).values({
          id: assetId,
          orgId: meta.orgId,
          uploaderId: ctx.user.id,
          blobId,
          originalName: meta.fileName,
          kind: meta.kind,
          visibility: "org",
          uploadedAt: now,
        });
        await tx.insert(jobs).values({
          id: jobId,
          blobId,
          orgId: meta.orgId,
          stage: "queued",
          status: "pending",
        });
      });
    } catch (error) {
      await removeFile(mediaAbs(originalKey));
      throw error;
    }

    committed = true;
    await cleanupUpload(body.uploadId);
    await enqueueAnalysis(blobId, jobId).catch((error) => {
      console.error("[upload] enqueue failed", error);
    });

    return ok({
      assetId,
      blobId,
      status: "queued",
      deduped: false,
      jobId,
    });
  } finally {
    if (!committed) {
      await removeFile(merged).catch(() => undefined);
    }
  }
});
