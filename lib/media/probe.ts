import sharp from "sharp";
import { runCommand } from "./exec";
import { isRawExtension } from "./kind";

export type ImageProbe = {
  width: number | null;
  height: number | null;
  capturedAt: Date | null;
  camera: string | null;
  gps: { lat: number; lon: number } | null;
  orientation: number | null;
  raw: Record<string, unknown>;
};

export type VideoProbe = {
  duration: number;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  fps: number | null;
  hasAudio: boolean;
  raw: Record<string, unknown>;
};

function parseExifDate(value: unknown): Date | null {
  if (typeof value !== "string" || !value) return null;
  const m = value.match(
    /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/,
  );
  if (m) {
    return new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4]),
      Number(m[5]),
      Number(m[6]),
    );
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export async function probeImage(
  filePath: string,
  ext: string,
): Promise<ImageProbe> {
  let width: number | null = null;
  let height: number | null = null;
  let orientation: number | null = null;

  try {
    const meta = await sharp(filePath, { limitInputPixels: 1_000_000_000 }).metadata();
    width = meta.width ?? null;
    height = meta.height ?? null;
    orientation = meta.orientation ?? null;
  } catch {
    // RAW and exotic formats may not be readable by sharp directly.
  }

  let capturedAt: Date | null = null;
  let camera: string | null = null;
  let gps: { lat: number; lon: number } | null = null;
  let raw: Record<string, unknown> = {};

  try {
    const { stdout } = await runCommand(
      "exiftool",
      [
        "-json",
        "-n",
        "-DateTimeOriginal",
        "-CreateDate",
        "-MediaCreateDate",
        "-Model",
        "-Make",
        "-GPSLatitude",
        "-GPSLongitude",
        "-Orientation",
        "-ImageWidth",
        "-ImageHeight",
        filePath,
      ],
      { timeoutMs: 30_000 },
    );
    const parsed = JSON.parse(stdout);
    const item = Array.isArray(parsed) ? parsed[0] : parsed;
    raw = item ?? {};
    capturedAt =
      parseExifDate(item?.DateTimeOriginal) ??
      parseExifDate(item?.CreateDate) ??
      parseExifDate(item?.MediaCreateDate);
    const make = typeof item?.Make === "string" ? item.Make.trim() : "";
    const model = typeof item?.Model === "string" ? item.Model.trim() : "";
    camera = `${make} ${model}`.trim() || null;
    if (typeof item?.GPSLatitude === "number" && typeof item?.GPSLongitude === "number") {
      gps = { lat: item.GPSLatitude, lon: item.GPSLongitude };
    }
    if (typeof item?.ImageWidth === "number" && !width) width = item.ImageWidth;
    if (typeof item?.ImageHeight === "number" && !height) height = item.ImageHeight;
    if (typeof item?.Orientation === "number") orientation = item.Orientation;
  } catch {
    // EXIF is best-effort.
  }

  return {
    width,
    height,
    capturedAt,
    camera,
    gps,
    orientation,
    raw,
    ...(isRawExtension(ext) ? {} : {}),
  };
}

export async function probeVideo(filePath: string): Promise<VideoProbe> {
  const { stdout } = await runCommand(
    "ffprobe",
    [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      filePath,
    ],
    { timeoutMs: 60_000 },
  );
  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      duration?: string;
    }>;
  };

  const video = parsed.streams?.find((s) => s.codec_type === "video");
  const audio = parsed.streams?.find((s) => s.codec_type === "audio");
  const duration = Number(parsed.format?.duration ?? video?.duration ?? 0);
  const rate = video?.avg_frame_rate ?? video?.r_frame_rate ?? "";
  const [num, den] = rate.split("/").map(Number);
  const fps = num && den ? num / den : null;

  return {
    duration: Number.isFinite(duration) ? duration : 0,
    width: video?.width ?? null,
    height: video?.height ?? null,
    videoCodec: video?.codec_name ?? null,
    audioCodec: audio?.codec_name ?? null,
    fps,
    hasAudio: Boolean(audio),
    raw: parsed as unknown as Record<string, unknown>,
  };
}
