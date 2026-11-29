import { createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { AppError, ErrorCodes } from "@/lib/api/errors";
import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { removeFile } from "@/lib/storage/local";
import { chunkPath, isUploadId, readUpload } from "@/lib/storage/uploads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PUT = withApi(async (req) => {
  const ctx = await requireAuth();
  const url = new URL(req.url);
  const uploadId = url.searchParams.get("uploadId") || "";
  const index = Number(url.searchParams.get("index"));

  if (!isUploadId(uploadId)) {
    throw new AppError(ErrorCodes.BAD_REQUEST, "无效的 uploadId");
  }
  if (!Number.isInteger(index) || index < 0) {
    throw new AppError(ErrorCodes.BAD_REQUEST, "无效的分片序号");
  }

  const meta = await readUpload(uploadId);
  if (meta.userId !== ctx.user.id) {
    throw new AppError(ErrorCodes.FORBIDDEN, "无权操作该上传");
  }
  if (index >= meta.totalChunks) {
    throw new AppError(ErrorCodes.CHUNK_MISSING, "分片序号超出范围");
  }
  if (!req.body) {
    throw new AppError(ErrorCodes.BAD_REQUEST, "请求体为空");
  }

  const declared = Number(req.headers.get("content-length") || "0");
  if (declared > meta.chunkSize + 1024) {
    throw new AppError(ErrorCodes.FILE_LIMIT, "分片过大");
  }

  const target = chunkPath(uploadId, index);
  await pipeline(
    Readable.fromWeb(req.body as unknown as import("stream/web").ReadableStream),
    createWriteStream(target),
  );

  const size = (await stat(target)).size;
  const maxAllowed =
    index === meta.totalChunks - 1
      ? meta.chunkSize
      : meta.chunkSize;
  if (size > maxAllowed) {
    await removeFile(target);
    throw new AppError(ErrorCodes.FILE_LIMIT, "分片大小超出限制");
  }

  return ok({ received: index, size });
});
