import { z } from "zod";
import { AppError, ErrorCodes } from "@/lib/api/errors";
import { rateLimit } from "@/lib/api/rate-limit";
import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { getConfig } from "@/lib/config";
import { searchAssets } from "@/lib/search/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  q: z.string().trim().min(1, "请输入搜索内容").max(200),
  from: z.string().optional(),
  to: z.string().optional(),
  kind: z.enum(["image", "video"]).optional(),
  uploaderId: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

export const POST = withApi(async (req) => {
  const ctx = await requireAuth();

  // 每次搜索都会实时调用模型解析意图，并发不设上限，改用每用户速率限制
  // 兜住异常流量，避免把共享配额打满后拖累后台分析任务。
  const limit = rateLimit(
    `search:${ctx.user.id}`,
    getConfig().ai.searchRateLimit,
    60_000,
  );
  if (!limit.ok) {
    throw new AppError(
      ErrorCodes.BAD_REQUEST,
      `搜索过于频繁，请 ${limit.retryAfter} 秒后重试`,
      429,
    );
  }

  const input = schema.parse(await req.json().catch(() => null));
  return ok(await searchAssets(ctx, input));
});
