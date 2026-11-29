import { eq } from "drizzle-orm";
import { z } from "zod";
import { AppError, ErrorCodes } from "@/lib/api/errors";
import { clientIp, rateLimit } from "@/lib/api/rate-limit";
import { ok, withApi } from "@/lib/api/response";
import { setAuthCookies } from "@/lib/auth/cookies";
import {
  clearLoginFailures,
  getLockRemainingMs,
  recordLoginFailure,
} from "@/lib/auth/login-attempts";
import { signAccessToken, signRefreshToken } from "@/lib/auth/jwt";
import { verifyPassword } from "@/lib/auth/password";
import { effectivePermissions } from "@/lib/auth/permissions";
import { getConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { organizations, users } from "@/lib/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  username: z.string().trim().min(1, "请填写用户名").max(64),
  password: z.string().min(1, "请填写密码").max(256),
});

export const POST = withApi(async (req) => {
  const rl = rateLimit(`login-ip:${clientIp(req)}`, 30, 60_000);
  if (!rl.ok) {
    throw new AppError(
      ErrorCodes.UNAUTHORIZED,
      `登录过于频繁，请 ${rl.retryAfter} 秒后重试`,
      429,
    );
  }

  const cfg = getConfig();
  if (!cfg.initialized) {
    throw new AppError(ErrorCodes.NOT_INITIALIZED, "系统尚未初始化");
  }

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(
      ErrorCodes.BAD_REQUEST,
      parsed.error.issues.map((i) => i.message).join("；"),
    );
  }

  const { username, password } = parsed.data;
  const lockMs = getLockRemainingMs(username);
  if (lockMs > 0) {
    throw new AppError(
      ErrorCodes.UNAUTHORIZED,
      `尝试次数过多，请 ${Math.ceil(lockMs / 60_000)} 分钟后重试`,
    );
  }

  const db = getDb();
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.username, username))
    .limit(1);

  if (!user || !(await verifyPassword(user.passwordHash, password))) {
    const result = recordLoginFailure(
      username,
      cfg.auth.maxLoginAttempts,
      cfg.auth.lockMinutes,
    );
    throw new AppError(
      ErrorCodes.UNAUTHORIZED,
      result.locked
        ? `尝试次数过多，账号已锁定 ${cfg.auth.lockMinutes} 分钟`
        : "用户名或密码错误",
    );
  }

  if (user.status !== "active") {
    throw new AppError(ErrorCodes.ACCOUNT_DISABLED, "账号已被禁用");
  }

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, user.orgId))
    .limit(1);
  if (!org || org.status !== "active") {
    throw new AppError(ErrorCodes.ACCOUNT_DISABLED, "所属组织已停用");
  }

  clearLoginFailures(username);
  await db
    .update(users)
    .set({ lastLoginAt: new Date() })
    .where(eq(users.id, user.id));

  const access = await signAccessToken(user);
  const refresh = await signRefreshToken(user);

  const res = ok({
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      orgId: user.orgId,
      orgName: org.name,
      mustChangePassword: user.mustChangePassword,
      permissions: effectivePermissions(user),
    },
  });
  setAuthCookies(res, { access, refresh });
  return res;
});
