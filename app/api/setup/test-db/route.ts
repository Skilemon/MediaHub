import { AppError, ErrorCodes } from "@/lib/api/errors";
import { clientIp, rateLimit } from "@/lib/api/rate-limit";
import { fail, ok, withApi } from "@/lib/api/response";
import { probeDatabase } from "@/lib/setup/db";
import { testDbSchema } from "@/lib/setup/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withApi(async (req) => {
  const rl = rateLimit(`setup-test:${clientIp(req)}`, 10, 60_000);
  if (!rl.ok) {
    return fail(
      ErrorCodes.BAD_REQUEST,
      `请求过于频繁，请 ${rl.retryAfter} 秒后重试`,
      429,
    );
  }

  const body = await req.json().catch(() => null);
  if (!body) throw new AppError(ErrorCodes.BAD_REQUEST, "请求体必须是 JSON");

  const parsed = testDbSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(
      ErrorCodes.BAD_REQUEST,
      parsed.error.issues.map((i) => i.message).join("；"),
    );
  }

  const probe = await probeDatabase(parsed.data.database);
  return ok(probe);
});
