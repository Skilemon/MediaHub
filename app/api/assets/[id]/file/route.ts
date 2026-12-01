import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { AppError, ErrorCodes } from "@/lib/api/errors";
import { withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { getAssetBundle } from "@/lib/assets/service";
import { mediaAbs } from "@/lib/storage/local";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function pickKey(
  variant: string,
  blob: Awaited<ReturnType<typeof getAssetBundle>>["blob"],
): { key: string; contentType: string } | null {
  switch (variant) {
    case "thumb":
      return blob.thumbKey ? { key: blob.thumbKey, contentType: "image/webp" } : null;
    case "display":
      return blob.displayKey
        ? { key: blob.displayKey, contentType: "image/webp" }
        : blob.storageKey && blob.kind === "image"
          ? { key: blob.storageKey, contentType: blob.mime }
          : null;
    case "poster":
      if (blob.posterKey) return { key: blob.posterKey, contentType: "image/jpeg" };
      if (blob.proxyKey) return { key: blob.proxyKey, contentType: "video/mp4" };
      return blob.storageKey ? { key: blob.storageKey, contentType: blob.mime } : null;
    case "proxy":
    case "play":
      if (blob.proxyKey) return { key: blob.proxyKey, contentType: "video/mp4" };
      return blob.storageKey ? { key: blob.storageKey, contentType: blob.mime } : null;
    case "original":
    default:
      return blob.storageKey
        ? { key: blob.storageKey, contentType: blob.mime }
        : null;
  }
}

function contentDisposition(name: string, download: boolean): string {
  const encoded = encodeURIComponent(name);
  return `${download ? "attachment" : "inline"}; filename*=UTF-8''${encoded}`;
}

export const GET = withApi<{ id: string }>(async (req, ctx) => {
  const auth = await requireAuth();
  const { id } = await ctx.params;
  // Soft-deleted assets stay readable for admins so the trash list can show
  // thumbnails; getAssetBundle ignores the flag for non-admins.
  const { asset, blob } = await getAssetBundle(auth, id, { includeDeleted: true });

  const url = new URL(req.url);
  const variant = url.searchParams.get("variant") || "original";
  const download = url.searchParams.get("download") === "1";
  const picked = pickKey(variant, blob);
  if (!picked) throw new AppError(ErrorCodes.NOT_FOUND, "文件尚未生成");

  const abs = mediaAbs(picked.key);
  const info = await stat(abs).catch(() => null);
  if (!info) throw new AppError(ErrorCodes.NOT_FOUND, "文件不存在");

  const disposition = contentDisposition(asset.originalName, download);

  if (process.env.USE_X_ACCEL === "1" && !download) {
    return new Response(null, {
      status: 200,
      headers: {
        "X-Accel-Redirect": `/_media/${picked.key}`,
        "Content-Type": picked.contentType,
        "Content-Disposition": disposition,
        "Cache-Control": "private, max-age=3600",
        "Accept-Ranges": "bytes",
      },
    });
  }

  const range = req.headers.get("range");
  const headers: Record<string, string> = {
    "Content-Type": picked.contentType,
    "Content-Disposition": disposition,
    "Cache-Control": "private, max-age=3600",
    "Accept-Ranges": "bytes",
  };

  if (range) {
    const match = range.match(/^bytes=(\d*)-(\d*)$/);
    if (!match) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${info.size}` },
      });
    }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Number(match[2]) : info.size - 1;
    if (start >= info.size || end < start) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${info.size}` },
      });
    }
    const safeEnd = Math.min(end, info.size - 1);
    const stream = createReadStream(abs, { start, end: safeEnd });
    headers["Content-Range"] = `bytes ${start}-${safeEnd}/${info.size}`;
    headers["Content-Length"] = String(safeEnd - start + 1);
    return new Response(
      Readable.toWeb(stream) as unknown as ReadableStream,
      { status: 206, headers },
    );
  }

  headers["Content-Length"] = String(info.size);
  return new Response(
    Readable.toWeb(createReadStream(abs)) as unknown as ReadableStream,
    { status: 200, headers },
  );
});
