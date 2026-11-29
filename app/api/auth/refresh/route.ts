import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { AppError, ErrorCodes } from "@/lib/api/errors";
import { ok, withApi } from "@/lib/api/response";
import { setAuthCookies } from "@/lib/auth/cookies";
import { signAccessToken, signRefreshToken, verifyRefreshToken } from "@/lib/auth/jwt";
import { REFRESH_COOKIE } from "@/lib/auth/cookies";
import { getConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { organizations, users } from "@/lib/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withApi(async () => {
  const cfg = getConfig();
  if (!cfg.initialized) {
    throw new AppError(ErrorCodes.NOT_INITIALIZED, "系统尚未初始化");
  }

  const jar = await cookies();
  const token = jar.get(REFRESH_COOKIE)?.value;
  if (!token) throw new AppError(ErrorCodes.UNAUTHORIZED, "会话已过期，请重新登录");

  const payload = await verifyRefreshToken(token);
  const db = getDb();
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, payload.uid))
    .limit(1);

  if (!user || user.status !== "active" || user.tokenVersion !== payload.tv) {
    throw new AppError(ErrorCodes.UNAUTHORIZED, "会话已失效，请重新登录");
  }

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, user.orgId))
    .limit(1);
  if (!org || org.status !== "active") {
    throw new AppError(ErrorCodes.ACCOUNT_DISABLED, "所属组织已停用");
  }

  const access = await signAccessToken(user);
  const refresh = await signRefreshToken(user);
  const res = ok({ ok: true });
  setAuthCookies(res, { access, refresh });
  return res;
});
