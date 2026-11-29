const IMAGE_EXTS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "gif",
  "heic",
  "heif",
  "tif",
  "tiff",
  "avif",
  "bmp",
  "dng",
  "cr2",
  "cr3",
  "nef",
  "arw",
  "raf",
  "orf",
  "rw2",
]);

const VIDEO_EXTS = new Set([
  "mp4",
  "m4v",
  "mov",
  "mkv",
  "webm",
  "avi",
  "ts",
  "mts",
  "m2ts",
  "flv",
  "wmv",
  "mpg",
  "mpeg",
  "3gp",
  "ogv",
]);

export const RAW_EXTS = new Set([
  "dng",
  "cr2",
  "cr3",
  "nef",
  "arw",
  "raf",
  "orf",
  "rw2",
]);

const MIME_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  tif: "image/tiff",
  tiff: "image/tiff",
  avif: "image/avif",
  bmp: "image/bmp",
  dng: "image/x-adobe-dng",
  cr2: "image/x-canon-cr2",
  cr3: "image/x-canon-cr3",
  nef: "image/x-nikon-nef",
  arw: "image/x-sony-arw",
  raf: "image/x-fuji-raf",
  orf: "image/x-olympus-orf",
  rw2: "image/x-panasonic-rw2",
  mp4: "video/mp4",
  m4v: "video/x-m4v",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  webm: "video/webm",
  avi: "video/x-msvideo",
  ts: "video/mp2t",
  mts: "video/mp2t",
  m2ts: "video/mp2t",
  flv: "video/x-flv",
  wmv: "video/x-ms-wmv",
  mpg: "video/mpeg",
  mpeg: "video/mpeg",
  "3gp": "video/3gpp",
  ogv: "video/ogg",
};

export function extensionOf(fileName: string): string {
  const clean = fileName.split(/[\\/]/).pop() ?? fileName;
  const index = clean.lastIndexOf(".");
  if (index <= 0) return "";
  return clean.slice(index + 1).toLowerCase();
}

export function kindFromExtension(ext: string): "image" | "video" | null {
  if (IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext)) return "video";
  return null;
}

export function isRawExtension(ext: string): boolean {
  return RAW_EXTS.has(ext);
}

export function mimeFromExtension(ext: string): string {
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

export function extensionForMime(mime: string): string {
  const entry = Object.entries(MIME_BY_EXT).find(([, value]) => value === mime);
  return entry ? `.${entry[0]}` : "";
}

export function sanitizeDisplayName(fileName: string): string {
  return (fileName.split(/[\\/]/).pop() ?? "未命名").slice(0, 200);
}
