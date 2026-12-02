import { z } from "zod";

const logLevelSchema = z.enum([
  "trace",
  "debug",
  "info",
  "warn",
  "error",
  "fatal",
]);

export const databaseConfigSchema = z.object({
  host: z.string().trim().min(1, "数据库主机不能为空"),
  port: z.number().int().min(1).max(65535),
  name: z.string().trim().min(1, "数据库名不能为空"),
  user: z.string().trim().min(1, "数据库用户不能为空"),
  password: z.string(),
  ssl: z.boolean(),
  poolMax: z.number().int().min(1).max(100),
});

export const appSectionSchema = z.object({
  name: z.string().trim().min(1).max(64),
  baseUrl: z.string().trim().min(1),
  timezone: z.string().trim().min(1),
  logLevel: logLevelSchema,
});

export const authConfigSchema = z.object({
  jwtAccessSecret: z.string(),
  jwtRefreshSecret: z.string(),
  accessTtlMinutes: z.number().int().min(1).max(1440),
  refreshTtlDays: z.number().int().min(1).max(365),
  maxLoginAttempts: z.number().int().min(1).max(100),
  lockMinutes: z.number().int().min(1).max(1440),
});

export const uploadConfigSchema = z.object({
  chunkSize: z.number().int().min(1024 * 1024),
  maxImageSize: z.number().int().positive(),
  maxVideoSize: z.number().int().positive(),
  freeSpaceFactor: z.number().min(1).max(10),
  freeSpaceReserve: z.number().int().min(0),
  clientConcurrency: z.number().int().min(1).max(10),
});

export const storageConfigSchema = z.object({
  root: z.string().trim().min(1),
  trashRetentionDays: z.number().int().min(1).max(3650),
  tmpTtlHours: z.number().int().min(1).max(720),
});

export const transcodeConfigSchema = z.object({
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
});

export const analysisConfigSchema = z.object({
  imageMaxEdge: z.number().int().min(256).max(8192),
  jpegQuality: z.number().int().min(40).max(100),
  frameMaxEdge: z.number().int().min(256).max(4096),
  maxFrames: z.number().int().min(4).max(400),
  segmentMinutes: z.number().int().min(1).max(120),
  sceneThreshold: z.number().min(0).max(1),
});

export const aiConfigSchema = z.object({
  baseUrl: z.string(),
  apiKey: z.string(),
  model: z.string(),
  embedModel: z.string(),
  embedBaseUrl: z.string().default(""),
  embedApiKey: z.string().default(""),
  embeddingEnabled: z.boolean(),
  embedDim: z.number().int().positive(),
  timeoutMs: z.number().int().min(1000).max(600000),
  maxRetries: z.number().int().min(0).max(10),
  concurrency: z.number().int().min(1).max(32),
  maxTokens: z.number().int().min(64).max(32768),
  /**
   * 搜索解析不受 concurrency 限制：每次搜索都实时调用模型，排队会直接
   * 变成用户等待。改用每用户速率限制兜底，避免异常流量（爬虫、循环
   * 调用）把共享配额打满，进而拖累后台分析任务。
   */
  searchRateLimit: z.number().int().min(1).max(600).default(20),
  /** 搜索解析的硬超时，超时即回落规则解析。 */
  searchTimeoutMs: z.number().int().min(500).max(30_000).default(3000),
});

export const searchConfigSchema = z.object({
  vectorTopK: z.number().int().min(1).max(500),
  keywordTopK: z.number().int().min(1).max(500),
  weights: z.object({
    vector: z.number().min(0).max(1),
    keyword: z.number().min(0).max(1),
    freshness: z.number().min(0).max(1),
  }),
  minVectorScore: z.number().min(0).max(1).default(0.3),
});

export const cleanupConfigSchema = z.object({
  cron: z.string().min(1),
});

export const appConfigSchema = z
  .object({
    version: z.number().int().positive(),
    initialized: z.boolean(),
    initializedAt: z.string().optional(),
    database: databaseConfigSchema,
    app: appSectionSchema,
    auth: authConfigSchema,
    upload: uploadConfigSchema,
    storage: storageConfigSchema,
    transcode: transcodeConfigSchema,
    analysis: analysisConfigSchema,
    ai: aiConfigSchema,
    search: searchConfigSchema,
    cleanup: cleanupConfigSchema,
  })
  .superRefine((cfg, ctx) => {
    if (!cfg.initialized) return;
    if (cfg.auth.jwtAccessSecret.length < 32) {
      ctx.addIssue({
        code: "custom",
        path: ["auth", "jwtAccessSecret"],
        message: "初始化后 JWT 访问密钥长度必须 ≥32",
      });
    }
    if (cfg.auth.jwtRefreshSecret.length < 32) {
      ctx.addIssue({
        code: "custom",
        path: ["auth", "jwtRefreshSecret"],
        message: "初始化后 JWT 刷新密钥长度必须 ≥32",
      });
    }
    if (cfg.ai.embeddingEnabled && cfg.ai.embedDim !== 1024) {
      ctx.addIssue({
        code: "custom",
        path: ["ai", "embedDim"],
        message: "当前版本向量维度固定为 1024（数据库列定义）",
      });
    }
  });

export type AppConfig = z.infer<typeof appConfigSchema>;
export type DatabaseConfig = z.infer<typeof databaseConfigSchema>;
export type AuthConfig = z.infer<typeof authConfigSchema>;
export type AiConfig = z.infer<typeof aiConfigSchema>;

export function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
}
