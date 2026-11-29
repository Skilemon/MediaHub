import { runCommand } from "./exec";
import type { AppConfig } from "@/lib/config/schema";

export type TranscodeProgress = (percent: number) => void;

function parseProgress(text: string): number | null {
  let us: number | null = null;
  for (const line of text.split("\n")) {
    const match = line.match(/^out_time_us=(\d+)/);
    if (match) us = Number(match[1]);
    const ms = line.match(/^out_time_ms=(\d+)/);
    if (ms && us === null) us = Number(ms[1]);
  }
  return us;
}

export async function transcodeToProxy(options: {
  input: string;
  output: string;
  duration: number;
  cfg: AppConfig["transcode"];
  targetHeight?: number;
  signal?: AbortSignal;
  onProgress?: TranscodeProgress;
}): Promise<void> {
  const { cfg } = options;
  const height = options.targetHeight ?? cfg.targetHeight;
  const baseArgs = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    options.input,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    "-vf",
    `scale=-2:${height}`,
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    cfg.audioBitrate,
    "-movflags",
    "+faststart",
    "-progress",
    "pipe:1",
    "-nostats",
  ];

  const codecArgs =
    cfg.hwaccel === "nvenc"
      ? ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", String(cfg.crf), "-b:v", "0"]
      : cfg.hwaccel === "qsv"
        ? ["-c:v", "h264_qsv", "-global_quality", String(cfg.crf)]
        : ["-c:v", "libx264", "-preset", cfg.preset, "-crf", String(cfg.crf)];

  let lastPercent = 0;
  const onStdout = (chunk: string) => {
    const us = parseProgress(chunk);
    if (us === null || options.duration <= 0) return;
    const percent = Math.min(
      99,
      Math.max(1, Math.round((us / 1_000_000 / options.duration) * 100)),
    );
    if (percent !== lastPercent) {
      lastPercent = percent;
      options.onProgress?.(percent);
    }
  };

  try {
    await runCommand(
      "ffmpeg",
      [...baseArgs, ...codecArgs, options.output],
      {
        timeoutMs: cfg.timeoutMinutes * 60_000,
        signal: options.signal,
        onStdout,
      },
    );
  } catch (error) {
    if (cfg.hwaccel !== "none") {
      // Hardware encoder may be unavailable; fall back to software once.
      await runCommand(
        "ffmpeg",
        [
          ...baseArgs,
          "-c:v",
          "libx264",
          "-preset",
          cfg.preset,
          "-crf",
          String(cfg.crf),
          options.output,
        ],
        {
          timeoutMs: cfg.timeoutMinutes * 60_000,
          signal: options.signal,
          onStdout,
        },
      );
      return;
    }
    throw error;
  }
}

export async function extractStill(options: {
  input: string;
  output: string;
  atSeconds: number;
  maxEdge?: number;
  quality?: number;
  signal?: AbortSignal;
}): Promise<void> {
  const maxEdge = options.maxEdge ?? 1280;
  await runCommand(
    "ffmpeg",
    [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-ss",
      options.atSeconds.toFixed(3),
      "-i",
      options.input,
      "-frames:v",
      "1",
      "-vf",
      `scale='min(${maxEdge},iw)':-2`,
      "-q:v",
      String(options.quality ?? 3),
      options.output,
    ],
    { timeoutMs: 120_000, signal: options.signal },
  );
}

export type FrameSegment = {
  index: number;
  start: number;
  end: number;
  timestamps: number[];
};

export function planFrames(
  duration: number,
  cfg: AppConfig["analysis"],
): FrameSegment[] {
  if (!Number.isFinite(duration) || duration <= 0) {
    return [{ index: 0, start: 0, end: 0, timestamps: [0] }];
  }

  const segmentSeconds = cfg.segmentMinutes * 60;
  const segments = Math.max(1, Math.ceil(duration / segmentSeconds));
  let perSegment: number;

  if (duration <= 600) {
    perSegment = Math.min(cfg.maxFrames, Math.max(12, Math.round(duration / 30)));
  } else if (duration <= 3600) {
    perSegment = 8;
  } else {
    perSegment = 6;
  }

  const maxTotal = cfg.maxFrames;
  if (segments * perSegment > maxTotal) {
    perSegment = Math.max(2, Math.floor(maxTotal / segments));
  }

  const result: FrameSegment[] = [];
  for (let i = 0; i < segments; i += 1) {
    const start = i * segmentSeconds;
    const end = Math.min(duration, start + segmentSeconds);
    const pad = (end - start) * 0.08;
    const usableStart = start + pad;
    const usableEnd = Math.max(usableStart + 0.1, end - pad);
    const timestamps: number[] = [];
    for (let j = 0; j < perSegment; j += 1) {
      const ratio = perSegment === 1 ? 0.5 : j / (perSegment - 1);
      const t = usableStart + (usableEnd - usableStart) * ratio;
      timestamps.push(Math.min(duration - 0.05, Math.max(0, Number(t.toFixed(2)))));
    }
    result.push({ index: i, start, end, timestamps });
  }
  return result;
}
