import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AppError, ErrorCodes } from "@/lib/api/errors";
import { ok, withApi } from "@/lib/api/response";
import { effectivePermissions } from "@/lib/auth/permissions";
import { requireAuth } from "@/lib/auth/session";
import { getConfig } from "@/lib/config";
import {
  extensionOf,
  kindFromExtension,
  sanitizeDisplayName,
} from "@/lib/media/kind";
import { assertDiskSpace } from "@/lib/storage/local";
import { createUpload } from "@/lib/storage/uploads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  fileName: z.string().min(1).max(255),
  size: z.number().int().positive(),
  mime: z.string().max(128).optional(),
  sha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .optional(),
});

export const POST = withApi(async (req) => {
  const ctx = await requireAuth();
  const permissions = effectivePermissions(ctx.user);
  if (!ctx.isAdmin && !permissions.canUpload) {
    throw new AppError(ErrorCodes.FORBIDDEN, "没有上传权限");
  }

  const body = await req.json().catch(() => null);
  const input = schema.parse(body);

  const ext = extensionOf(input.fileName);
  const kind = kindFromExtension(ext);
  if (!kind) {
    throw new AppError(
      ErrorCodes.UNSUPPORTED_TYPE,
      `不支持的文件类型：${ext ? `.${ext}` : "无扩展名"}`,
    );
  }

  const cfg = getConfig();
  const max =
    kind === "image" ? cfg.upload.maxImageSize : cfg.upload.maxVideoSize;
  if (input.size > max) {
    throw new AppError(
      ErrorCodes.FILE_LIMIT,
      `文件超过上限（${(max / 1024 ** 2).toFixed(0)} MB）`,
    );
  }

  await assertDiskSpace(input.size);

  const uploadId = randomUUID();
  const chunkSize = cfg.upload.chunkSize;
  const totalChunks = Math.max(1, Math.ceil(input.size / chunkSize));

  await createUpload({
    id: uploadId,
    orgId: ctx.org.id,
    userId: ctx.user.id,
    fileName: sanitizeDisplayName(input.fileName),
    ext: `.${ext}`,
    kind,
    size: input.size,
    chunkSize,
    totalChunks,
    createdAt: new Date().toISOString(),
  });

  return ok({
    uploadId,
    chunkSize,
    totalChunks,
    uploadedChunks: [] as number[],
    kind,
    ext: `.${ext}`,
  });
});
