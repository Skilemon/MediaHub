import { randomInt } from "node:crypto";
import { and, count, desc, eq, ilike, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { AppError, ErrorCodes } from "@/lib/api/errors";
import { isInSubtree, type AuthContext } from "@/lib/auth/session";
import {
  assertNoEscalation,
  effectivePermissions,
} from "@/lib/auth/permissions";
import { hashPassword, validatePasswordStrength } from "@/lib/auth/password";
import { getDb } from "@/lib/db";
import {
  DEFAULT_USER_PERMISSIONS,
  organizations,
  users,
  type UserPermissions,
} from "@/lib/db/schema";
import type {
  createOrgSchema,
  createUserSchema,
  updateOrgSchema,
  updateUserSchema,
} from "./schema";
import type { z } from "zod";

type CreateOrgInput = z.infer<typeof createOrgSchema>;
type UpdateOrgInput = z.infer<typeof updateOrgSchema>;
type CreateUserInput = z.infer<typeof createUserSchema>;
type UpdateUserInput = z.infer<typeof updateUserSchema>;

const MAX_DEPTH = 10;

function requirePermission(ctx: AuthContext, allowed: boolean, message: string) {
  if (!allowed) throw new AppError(ErrorCodes.FORBIDDEN, message);
}

function generateTempPassword(): string {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz";
  const digits = "23456789";
  const all = letters + digits;
  const pick = (chars: string) => chars[randomInt(0, chars.length)];
  const chars = [pick(letters), pick(digits)];
  while (chars.length < 12) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join("");
}

async function getOrgInScope(ctx: AuthContext, orgId: string) {
  const [org] = await getDb()
    .select()
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!org) throw new AppError(ErrorCodes.NOT_FOUND, "组织不存在");
  if (!isInSubtree(ctx, org.path)) {
    throw new AppError(ErrorCodes.ORG_LEVEL, "无权操作该组织");
  }
  return org;
}

async function getUserInScope(ctx: AuthContext, userId: string) {
  const db = getDb();
  const [row] = await db
    .select({ user: users, org: organizations })
    .from(users)
    .innerJoin(organizations, eq(users.orgId, organizations.id))
    .where(eq(users.id, userId))
    .limit(1);
  if (!row) throw new AppError(ErrorCodes.NOT_FOUND, "用户不存在");
  if (!isInSubtree(ctx, row.org.path)) {
    throw new AppError(ErrorCodes.ORG_LEVEL, "无权操作该用户");
  }
  return row;
}

export async function listOrgs(ctx: AuthContext) {
  const db = getDb();
  const where = ctx.isAdmin
    ? undefined
    : sql`${organizations.path} like ${`${ctx.org.path}%`}`;

  const rows = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      parentId: organizations.parentId,
      path: organizations.path,
      depth: organizations.depth,
      status: organizations.status,
      storageQuota: organizations.storageQuota,
      remark: organizations.remark,
      createdAt: organizations.createdAt,
      userCount: sql<number>`(select count(*) from users u where u.org_id = organizations.id)::int`,
      assetCount: ctx.isAdmin
        ? sql<number>`(select count(*) from assets a where a.org_id = organizations.id and a.deleted_at is null)::int`
        : sql<number>`(select count(*) from assets a where a.org_id = organizations.id and a.deleted_at is null and (a.visibility = 'org' or a.uploader_id = ${ctx.user.id}))::int`,
    })
    .from(organizations)
    .where(where)
    .orderBy(organizations.path);

  return rows;
}

export async function createOrg(ctx: AuthContext, input: CreateOrgInput) {
  const db = getDb();
  const permissions = effectivePermissions(ctx.user);
  requirePermission(
    ctx,
    ctx.isAdmin || permissions.canCreateChildOrg,
    "没有创建下属组织的权限",
  );

  const parentId = input.parentId ?? ctx.org.id;
  const parent = await getOrgInScope(ctx, parentId);
  if (parent.depth + 1 > MAX_DEPTH) {
    throw new AppError(ErrorCodes.ORG_LEVEL, `组织层级最多 ${MAX_DEPTH} 级`);
  }

  if (!ctx.isAdmin) {
    const [{ value: childCount }] = await db
      .select({ value: count() })
      .from(organizations)
      .where(eq(organizations.parentId, parent.id));
    if (Number(childCount) >= permissions.maxChildOrgs) {
      throw new AppError(
        ErrorCodes.PERMISSION_ESCALATION,
        `已达可创建下属组织上限（${permissions.maxChildOrgs}）`,
      );
    }
  }

  const [duplicate] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(
      and(
        eq(organizations.parentId, parent.id),
        sql`lower(${organizations.name}) = lower(${input.name})`,
      ),
    )
    .limit(1);
  if (duplicate) {
    throw new AppError(ErrorCodes.BAD_REQUEST, "同级组织下已存在同名组织");
  }

  const id = crypto.randomUUID();
  const [created] = await db
    .insert(organizations)
    .values({
      id,
      name: input.name,
      parentId: parent.id,
      path: `${parent.path}${id}/`,
      depth: parent.depth + 1,
      status: "active",
      remark: input.remark ?? null,
      createdBy: ctx.user.id,
    })
    .returning();

  return created;
}

export async function updateOrg(
  ctx: AuthContext,
  orgId: string,
  input: UpdateOrgInput,
) {
  const target = await getOrgInScope(ctx, orgId);

  if (!ctx.isAdmin) {
    const permissions = effectivePermissions(ctx.user);
    requirePermission(
      ctx,
      permissions.canCreateChildOrg,
      "没有管理下属组织的权限",
    );
    if (target.path === ctx.org.path) {
      throw new AppError(ErrorCodes.FORBIDDEN, "不能修改自己所属组织的名称");
    }
    const onlyRename =
      input.name !== undefined &&
      input.status === undefined &&
      input.storageQuota === undefined &&
      input.remark === undefined;
    if (!onlyRename) {
      throw new AppError(ErrorCodes.FORBIDDEN, "只能修改下属组织的名称");
    }
  }

  if (input.name !== undefined) {
    const db = getDb();
    const sibling = target.parentId
      ? eq(organizations.parentId, target.parentId)
      : isNull(organizations.parentId);
    const [duplicate] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(
        and(
          sibling,
          ne(organizations.id, orgId),
          sql`lower(${organizations.name}) = lower(${input.name})`,
        ),
      )
      .limit(1);
    if (duplicate) {
      throw new AppError(ErrorCodes.BAD_REQUEST, "同级组织下已存在同名组织");
    }
  }

  const [updated] = await getDb()
    .update(organizations)
    .set({
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.storageQuota !== undefined
        ? { storageQuota: input.storageQuota }
        : {}),
      ...(input.remark !== undefined ? { remark: input.remark } : {}),
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, orgId))
    .returning();
  return updated;
}

export async function listUsers(
  ctx: AuthContext,
  params: {
    page: number;
    pageSize: number;
    orgId?: string;
    keyword?: string;
  },
) {
  const db = getDb();
  const conditions: SQL[] = [];

  if (!ctx.isAdmin) {
    conditions.push(sql`${organizations.path} like ${`${ctx.org.path}%`}`);
  }
  if (params.orgId) {
    const org = await getOrgInScope(ctx, params.orgId);
    conditions.push(eq(users.orgId, org.id));
  }
  if (params.keyword) {
    conditions.push(
      or(
        ilike(users.username, `%${params.keyword}%`),
        ilike(users.displayName, `%${params.keyword}%`),
      )!,
    );
  }

  const where = conditions.length ? and(...conditions) : undefined;

  const offset = (params.page - 1) * params.pageSize;

  const rows = await db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      role: users.role,
      status: users.status,
      permissions: users.permissions,
      mustChangePassword: users.mustChangePassword,
      lastLoginAt: users.lastLoginAt,
      createdAt: users.createdAt,
      orgId: users.orgId,
      orgName: organizations.name,
      orgPath: organizations.path,
    })
    .from(users)
    .innerJoin(organizations, eq(users.orgId, organizations.id))
    .where(where)
    .orderBy(desc(users.createdAt))
    .limit(params.pageSize)
    .offset(offset);

  const [{ value: total }] = await db
    .select({ value: count() })
    .from(users)
    .innerJoin(organizations, eq(users.orgId, organizations.id))
    .where(where);

  return {
    items: rows.map((row) => ({
      ...row,
      permissions: { ...DEFAULT_USER_PERMISSIONS, ...(row.permissions ?? {}) },
    })),
    total: Number(total),
    page: params.page,
    pageSize: params.pageSize,
  };
}

export async function createUser(ctx: AuthContext, input: CreateUserInput) {
  const db = getDb();
  const permissions = effectivePermissions(ctx.user);
  requirePermission(
    ctx,
    ctx.isAdmin || permissions.canCreateUser,
    "没有创建用户的权限",
  );

  const orgId = input.orgId ?? ctx.org.id;
  const org = await getOrgInScope(ctx, orgId);

  if (!ctx.isAdmin) {
    if (input.role && input.role !== "user") {
      throw new AppError(ErrorCodes.PERMISSION_ESCALATION, "不能创建管理员账号");
    }
    const [{ value: userCount }] = await db
      .select({ value: count() })
      .from(users)
      .where(eq(users.orgId, org.id));
    if (Number(userCount) >= permissions.maxUsers) {
      throw new AppError(
        ErrorCodes.PERMISSION_ESCALATION,
        `该组织用户数已达上限（${permissions.maxUsers}）`,
      );
    }
    const escalation = assertNoEscalation(
      permissions,
      input.permissions ?? {},
    );
    if (escalation) {
      throw new AppError(ErrorCodes.PERMISSION_ESCALATION, escalation);
    }
  }

  const [duplicate] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, input.username))
    .limit(1);
  if (duplicate) {
    throw new AppError(ErrorCodes.USERNAME_TAKEN, "用户名已存在");
  }

  const initialPassword = input.password || generateTempPassword();
  if (input.password) {
    const strength = validatePasswordStrength(input.password);
    if (strength) throw new AppError(ErrorCodes.BAD_REQUEST, strength);
  }

  const mergedPermissions: UserPermissions = {
    ...DEFAULT_USER_PERMISSIONS,
    ...(input.role === "admin"
      ? {
          canCreateChildOrg: true,
          canCreateUser: true,
          canResetSubPassword: true,
          maxChildOrgs: 100000,
          maxUsers: 100000,
        }
      : {}),
    ...(input.permissions ?? {}),
  };

  const [created] = await db
    .insert(users)
    .values({
      username: input.username,
      passwordHash: await hashPassword(initialPassword),
      displayName: input.displayName,
      orgId: org.id,
      role: input.role ?? "user",
      permissions: mergedPermissions,
      status: "active",
      mustChangePassword: true,
      createdBy: ctx.user.id,
    })
    .returning();

  return {
    id: created.id,
    username: created.username,
    displayName: created.displayName,
    orgId: created.orgId,
    orgName: org.name,
    initialPassword,
  };
}

export async function updateUser(
  ctx: AuthContext,
  userId: string,
  input: UpdateUserInput,
) {
  const db = getDb();
  const { user: target, org } = await getUserInScope(ctx, userId);
  if (target.id === ctx.user.id) {
    throw new AppError(ErrorCodes.BAD_REQUEST, "请使用「修改密码」更新自己的账号");
  }

  const permissions = effectivePermissions(ctx.user);
  if (!ctx.isAdmin) {
    requirePermission(
      ctx,
      permissions.canCreateUser,
      "没有管理下属用户的权限",
    );
    if (target.role === "admin") {
      throw new AppError(ErrorCodes.FORBIDDEN, "无权修改管理员账号");
    }
    if (input.permissions) {
      const escalation = assertNoEscalation(permissions, input.permissions);
      if (escalation) {
        throw new AppError(ErrorCodes.PERMISSION_ESCALATION, escalation);
      }
    }
  }

  const nextPermissions = input.permissions
    ? { ...DEFAULT_USER_PERMISSIONS, ...(target.permissions ?? {}), ...input.permissions }
    : undefined;

  const [updated] = await db
    .update(users)
    .set({
      ...(input.displayName !== undefined
        ? { displayName: input.displayName }
        : {}),
      ...(input.status !== undefined
        ? {
            status: input.status,
            ...(input.status === "disabled"
              ? { tokenVersion: target.tokenVersion + 1 }
              : {}),
          }
        : {}),
      ...(nextPermissions ? { permissions: nextPermissions } : {}),
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId))
    .returning();

  return {
    id: updated.id,
    username: updated.username,
    displayName: updated.displayName,
    status: updated.status,
    role: updated.role,
    orgId: updated.orgId,
    orgName: org.name,
    permissions: { ...DEFAULT_USER_PERMISSIONS, ...(updated.permissions ?? {}) },
  };
}

export async function resetUserPassword(ctx: AuthContext, userId: string) {
  const db = getDb();
  const { user: target } = await getUserInScope(ctx, userId);
  const permissions = effectivePermissions(ctx.user);

  if (!ctx.isAdmin) {
    requirePermission(
      ctx,
      permissions.canResetSubPassword,
      "没有重置下属密码的权限",
    );
    if (target.role === "admin") {
      throw new AppError(ErrorCodes.FORBIDDEN, "无权重置管理员密码");
    }
  }

  const initialPassword = generateTempPassword();
  await db
    .update(users)
    .set({
      passwordHash: await hashPassword(initialPassword),
      mustChangePassword: true,
      tokenVersion: target.tokenVersion + 1,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId));

  return { username: target.username, initialPassword };
}
