import { z } from "zod";
import { AppError, ErrorCodes } from "@/lib/api/errors";
import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { listAssets } from "@/lib/assets/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(24),
  kind: z.enum(["image", "video"]).optional(),
  uploaderId: z.string().uuid().optional(),
  orgId: z.string().uuid().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  q: z.string().trim().max(100).optional(),
});

export const GET = withApi(async (req) => {
  const ctx = await requireAuth();
  const url = new URL(req.url);
  const params = querySchema.parse({
    page: url.searchParams.get("page") ?? undefined,
    pageSize: url.searchParams.get("pageSize") ?? undefined,
    kind: url.searchParams.get("kind") ?? undefined,
    uploaderId: url.searchParams.get("uploaderId") ?? undefined,
    orgId: url.searchParams.get("orgId") ?? undefined,
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
    q: url.searchParams.get("q") ?? undefined,
  });
  if (params.from || params.to) {
    const from = params.from ? new Date(params.from) : null;
    const to = params.to ? new Date(params.to) : null;
    if (from && Number.isNaN(from.getTime())) {
      throw new AppError(ErrorCodes.BAD_REQUEST, "开始时间格式不正确");
    }
    if (to && Number.isNaN(to.getTime())) {
      throw new AppError(ErrorCodes.BAD_REQUEST, "结束时间格式不正确");
    }
    if (from && to) {
      if (from > to) {
        throw new AppError(ErrorCodes.BAD_REQUEST, "开始时间不能晚于结束时间");
      }
      if (to.getTime() - from.getTime() > 366 * 86_400_000) {
        throw new AppError(ErrorCodes.BAD_REQUEST, "自定义时间范围不能超过 1 年");
      }
    }
  }
  return ok(await listAssets(ctx, params));
});
