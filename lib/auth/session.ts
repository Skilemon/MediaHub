import { eq, like } from "drizzle-orm";
import { cookies } from "next/headers";
import { ErrorCodes, AppError } from "@/lib/api/errors";
import { getConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import {
  organizations,
  users,
  type Organization,
  type User,
} from "@/lib/db/schema";
import { ACCESS_COOKIE } from "./cookies";
import { verifyAccessToken } from "./jwt";

export type AuthContext = {
  user: User;
  org: Organization;
  isAdmin: boolean;
};

export async function getOptionalAuth(): Promise<AuthContext | null> {
  const cfg = getConfig();
  if (!cfg.initialized) return null;

  const jar = await cookies();
  const token = jar.get(ACCESS_COOKIE)?.value;
  if (!token) return null;

  try {
    const payload = await verifyAccessToken(token);
    const db = getDb();
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, payload.uid))
      .limit(1);
    if (!user) return null;
    if (user.status !== "active") return null;
    if (user.tokenVersion !== payload.tv) return null;

    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, user.orgId))
      .limit(1);
    if (!org || org.status !== "active") return null;

    return { user, org, isAdmin: user.role === "admin" };
  } catch {
    return null;
  }
}

export async function requireAuth(): Promise<AuthContext> {
  const cfg = getConfig();
  if (!cfg.initialized) {
    throw new AppError(ErrorCodes.NOT_INITIALIZED, "系统尚未初始化");
  }
  const jar = await cookies();
  if (!jar.get(ACCESS_COOKIE)?.value) {
    throw new AppError(ErrorCodes.UNAUTHORIZED, "请先登录");
  }
  const ctx = await getOptionalAuth();
  if (!ctx) {
    throw new AppError(ErrorCodes.UNAUTHORIZED, "登录已失效，请重新登录");
  }
  return ctx;
}

export async function requireAdmin(): Promise<AuthContext> {
  const ctx = await requireAuth();
  if (!ctx.isAdmin) {
    throw new AppError(ErrorCodes.FORBIDDEN, "仅系统管理员可操作");
  }
  return ctx;
}

export type OrgScope = { all: boolean; orgIds: string[] };

export async function resolveOrgScope(ctx: AuthContext): Promise<OrgScope> {
  if (ctx.isAdmin) return { all: true, orgIds: [] };
  const rows = await getDb()
    .select({ id: organizations.id })
    .from(organizations)
    .where(like(organizations.path, `${ctx.org.path}%`));
  return { all: false, orgIds: rows.map((r) => r.id) };
}

/** True when target org is inside actor's subtree (or actor is admin). */
export function isInSubtree(ctx: AuthContext, targetPath: string): boolean {
  if (ctx.isAdmin) return true;
  return targetPath.startsWith(ctx.org.path);
}
