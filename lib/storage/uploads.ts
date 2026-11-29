import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { join } from "node:path";
import { getTmpRoot } from "@/lib/config";
import { ensureDir, fileExists, removeDir, tmpAbs } from "./local";

export type UploadMeta = {
  id: string;
  orgId: string;
  userId: string;
  fileName: string;
  ext: string;
  kind: "image" | "video";
  size: number;
  chunkSize: number;
  totalChunks: number;
  createdAt: string;
};

export type UploadState = UploadMeta & { uploadedChunks: number[] };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUploadId(value: string): boolean {
  return UUID_RE.test(value);
}

export function uploadDir(uploadId: string): string {
  return join(getTmpRoot(), "uploads", uploadId);
}

function metaPath(uploadId: string): string {
  return join(uploadDir(uploadId), "meta.json");
}

export function chunkPath(uploadId: string, index: number): string {
  return join(uploadDir(uploadId), `chunk_${index}`);
}

export async function createUpload(meta: UploadMeta): Promise<void> {
  await ensureDir(uploadDir(meta.id));
  await writeFile(metaPath(meta.id), JSON.stringify(meta), "utf8");
}

export async function readUpload(uploadId: string): Promise<UploadState> {
  const raw = await readFile(metaPath(uploadId), "utf8");
  const meta = JSON.parse(raw) as UploadMeta;
  const uploaded: number[] = [];
  for (let i = 0; i < meta.totalChunks; i += 1) {
    if (await fileExists(chunkPath(uploadId, i))) uploaded.push(i);
  }
  return { ...meta, uploadedChunks: uploaded };
}

export async function cleanupUpload(uploadId: string): Promise<void> {
  await removeDir(uploadDir(uploadId));
}

export async function mergeUpload(
  meta: UploadState,
): Promise<{ path: string; sha256: string }> {
  const mergedPath = join(uploadDir(meta.id), `merged${meta.ext}`);
  const hash = createHash("sha256");
  const out = createWriteStream(mergedPath);

  try {
    for (let i = 0; i < meta.totalChunks; i += 1) {
      const part = chunkPath(meta.id, i);
      if (!(await fileExists(part))) {
        throw new Error(`分片 ${i} 缺失`);
      }
      const stream = (await import("node:fs")).createReadStream(part);
      for await (const chunk of stream) {
        hash.update(chunk as Buffer);
        if (!out.write(chunk)) {
          await once(out, "drain");
        }
      }
    }
    out.end();
    await once(out, "finish");
  } catch (error) {
    out.destroy();
    throw error;
  }

  return { path: mergedPath, sha256: hash.digest("hex") };
}

export function tmpUploadsRoot(): string {
  return tmpAbs("uploads");
}
