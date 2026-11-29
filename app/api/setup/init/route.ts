import { AppError, ErrorCodes } from "@/lib/api/errors";
import { clientIp, rateLimit } from "@/lib/api/rate-limit";
import { fail, ok, withApi } from "@/lib/api/response";
import { isInitialized } from "@/lib/config";
import { initializeSystem } from "@/lib/setup/db";
import { initSchema } from "@/lib/setup/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withApi(async (req) => {
  const rl = rateLimit(`setup-init:${clientIp(req)}`, 5, 60_000);
  if (!rl.ok) {
    return fail(
      ErrorCodes.BAD_REQUEST,
      `请求过于频繁，请 ${rl.retryAfter} 秒后重试`,
      429,
    );
  }

  if (isInitialized()) {
    throw new AppError(ErrorCodes.BAD_REQUEST, "系统已完成初始化，不能重复操作");
  }

  const body = await req.json().catch(() => null);
  if (!body) throw new AppError(ErrorCodes.BAD_REQUEST, "请求体必须是 JSON");

  const parsed = initSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(
      ErrorCodes.BAD_REQUEST,
      parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("；"),
    );
  }

  const proto =
    req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    new URL(req.url).protocol.replace(":", "");
  const host = req.headers.get("host") || new URL(req.url).host;
  const baseUrl = `${proto}://${host}`;

  const result = await initializeSystem(parsed.data, baseUrl);
  return ok(result);
});
