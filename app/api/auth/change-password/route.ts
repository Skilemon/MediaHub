import { eq } from "drizzle-orm";
import { z } from "zod";
import { AppError, ErrorCodes } from "@/lib/api/errors";
import { ok, withApi } from "@/lib/api/response";
import { clearAuthCookies } from "@/lib/auth/cookies";
import { hashPassword, validatePasswordStrength, verifyPassword } from "@/lib/auth/password";
import { requireAuth } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { users } from "@/lib/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  oldPassword: z.string().min(1, "请填写原密码"),
  newPassword: z.string().min(1, "请填写新密码"),
});

export const POST = withApi(async (req) => {
  const { user } = await requireAuth();
  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(
      ErrorCodes.BAD_REQUEST,
      parsed.error.issues.map((i) => i.message).join("；"),
    );
  }

  const { oldPassword, newPassword } = parsed.data;
  if (!(await verifyPassword(user.passwordHash, oldPassword))) {
    throw new AppError(ErrorCodes.BAD_REQUEST, "原密码不正确");
  }

  const strength = validatePasswordStrength(newPassword);
  if (strength) throw new AppError(ErrorCodes.BAD_REQUEST, strength);
  if (oldPassword === newPassword) {
    throw new AppError(ErrorCodes.BAD_REQUEST, "新密码不能与原密码相同");
  }

  await getDb()
    .update(users)
    .set({
      passwordHash: await hashPassword(newPassword),
      mustChangePassword: false,
      tokenVersion: user.tokenVersion + 1,
      updatedAt: new Date(),
    })
    .where(eq(users.id, user.id));

  const res = ok({ ok: true });
  clearAuthCookies(res);
  return res;
});
