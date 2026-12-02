import { z } from "zod";
import { AppError, ErrorCodes } from "@/lib/api/errors";
import { ok, withApi } from "@/lib/api/response";
import { requireAdmin } from "@/lib/auth/session";
import {
  getConfig,
  redactConfig,
  reloadConfig,
  writeConfigAtomic,
} from "@/lib/config";
import { appConfigSchema } from "@/lib/config/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  await requireAdmin();
  return ok(redactConfig(getConfig()));
});

const schema = z.object({
  ai: z
    .object({
      baseUrl: z.string().trim().max(512),
      apiKey: z.string().max(4096),
      model: z.string().trim().max(128),
      embedModel: z.string().trim().max(128),
      embedBaseUrl: z.string().trim().max(512),
      embedApiKey: z.string().max(4096),
      embeddingEnabled: z.boolean(),
      timeoutMs: z.number().int().min(1000).max(600000),
      maxRetries: z.number().int().min(0).max(10),
      concurrency: z.number().int().min(1).max(32),
      maxTokens: z.number().int().min(64).max(32768),
      searchRateLimit: z.number().int().min(1).max(600),
      searchTimeoutMs: z.number().int().min(500).max(30_000),
    })
    .partial(),
  upload: z
    .object({
      chunkSize: z.number().int().min(1024 * 1024),
      maxImageSize: z.number().int().positive(),
      maxVideoSize: z.number().int().positive(),
      freeSpaceFactor: z.number().min(1).max(10),
      freeSpaceReserve: z.number().int().min(0),
      clientConcurrency: z.number().int().min(1).max(10),
    })
    .partial(),
  transcode: z
    .object({
      enabled: z.boolean(),
      targetHeight: z.number().int().min(144).max(2160),
      crf: z.number().int().min(0).max(51),
      preset: z.enum([
        "ultrafast",
        "superfast",
        "veryfast",
        "faster",
        "fast",
        "medium",
        "slow",
        "slower",
        "veryslow",
      ]),
      audioBitrate: z.string().regex(/^\d+k$/),
      hwaccel: z.enum(["none", "nvenc", "qsv", "vaapi"]),
      concurrency: z.number().int().min(1).max(8),
      timeoutMinutes: z.number().int().min(1).max(1440),
      keepPlaybackProxy: z.boolean(),
    })
    .partial(),
  app: z
    .object({
      name: z.string().trim().min(1).max(64),
      baseUrl: z.string().trim().min(1),
      timezone: z.string().trim().min(1),
      logLevel: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]),
    })
    .partial(),
}).partial();

export const PUT = withApi(async (req) => {
  await requireAdmin();
  const input = schema.parse(await req.json().catch(() => null));
  const current = getConfig();

  if (input.ai?.apiKey === "******") delete input.ai.apiKey;
  if (input.ai?.embedApiKey === "******") delete input.ai.embedApiKey;

  const merged = {
    ...current,
    app: { ...current.app, ...(input.app ?? {}) },
    upload: { ...current.upload, ...(input.upload ?? {}) },
    transcode: { ...current.transcode, ...(input.transcode ?? {}) },
    ai: { ...current.ai, ...(input.ai ?? {}) },
  };

  const parsed = appConfigSchema.safeParse(merged);
  if (!parsed.success) {
    throw new AppError(
      ErrorCodes.BAD_REQUEST,
      parsed.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("；"),
    );
  }

  writeConfigAtomic(parsed.data);
  reloadConfig();
  return ok(redactConfig(parsed.data));
});
