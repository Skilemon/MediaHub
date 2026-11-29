import { createReadStream } from "node:fs";
import {
  mkdir,
  rename,
  rm,
  stat,
  statfs,
  unlink,
} from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, resolve, sep } from "node:path";
import { getDataRoot, getMediaRoot, getTmpRoot } from "@/lib/config";

export function safeJoin(root: string, relative: string): string {
  const full = resolve(root, relative);
  if (full !== root && !full.startsWith(root.endsWith(sep) ? root : root + sep)) {
    throw new Error("非法的文件路径");
  }
  return full;
}

export function mediaAbs(key: string): string {
  return safeJoin(getMediaRoot(), key);
}

export function tmpAbs(relative: string): string {
  return safeJoin(getTmpRoot(), relative);
}

export function dateParts(date = new Date()): { y: string; m: string; d: string } {
  return {
    y: String(date.getFullYear()),
    m: String(date.getMonth() + 1).padStart(2, "0"),
    d: String(date.getDate()).padStart(2, "0"),
  };
}

export function buildOriginalKey(
  orgId: string,
  blobId: string,
  ext: string,
  date = new Date(),
): string {
  const { y, m, d } = dateParts(date);
  return `${orgId}/${y}/${m}/${d}/${blobId}/original${ext}`;
}

export function buildArtifactKey(
  orgId: string,
  blobId: string,
  name: string,
  date = new Date(),
): string {
  const { y, m, d } = dateParts(date);
  return `${orgId}/${y}/${m}/${d}/${blobId}/${name}`;
}

export async function ensureDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}

export async function moveFile(from: string, to: string): Promise<void> {
  await ensureDir(dirname(to));
  await rename(from, to);
}

export async function removeFile(path: string): Promise<void> {
  await unlink(path).catch(() => undefined);
}

export async function removeDir(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}

export async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export async function fileSize(path: string): Promise<number> {
  const info = await stat(path);
  return info.size;
}

export async function freeBytes(): Promise<number> {
  const info = await statfs(getDataRoot());
  return Number(info.bavail) * Number(info.bsize);
}

export async function assertDiskSpace(fileSize: number): Promise<void> {
  const { getConfig } = await import("@/lib/config");
  const cfg = getConfig();
  const need =
    Math.ceil(fileSize * cfg.upload.freeSpaceFactor) + cfg.upload.freeSpaceReserve;
  const free = await freeBytes();
  if (free < need) {
    const { AppError, ErrorCodes } = await import("@/lib/api/errors");
    throw new AppError(
      ErrorCodes.FILE_LIMIT,
      `磁盘空间不足：需要 ${(need / 1024 ** 3).toFixed(1)} GB，剩余 ${(free / 1024 ** 3).toFixed(1)} GB`,
    );
  }
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest("hex");
}

export { createReadStream };
