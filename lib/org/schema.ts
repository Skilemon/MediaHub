import { z } from "zod";

export const permissionsPatchSchema = z
  .object({
    canUpload: z.boolean(),
    canRenameAsset: z.boolean(),
    canDeleteOwnAsset: z.boolean(),
    canCreateChildOrg: z.boolean(),
    canCreateUser: z.boolean(),
    canResetSubPassword: z.boolean(),
    maxChildOrgs: z.number().int().min(0).max(100000),
    maxUsers: z.number().int().min(0).max(100000),
  })
  .partial();

export const createOrgSchema = z.object({
  name: z.string().trim().min(1, "请填写组织名称").max(64),
  parentId: z.string().uuid().optional(),
  remark: z.string().max(500).optional(),
});

export const updateOrgSchema = z.object({
  name: z.string().trim().min(1).max(64).optional(),
  status: z.enum(["active", "disabled"]).optional(),
  storageQuota: z.number().int().min(0).nullable().optional(),
  remark: z.string().max(500).nullable().optional(),
});

export const createUserSchema = z.object({
  orgId: z.string().uuid().optional(),
  username: z
    .string()
    .trim()
    .min(3, "用户名至少 3 位")
    .max(32)
    .regex(/^[A-Za-z0-9_.-]+$/, "用户名只能包含字母、数字、下划线、点、中划线"),
  displayName: z.string().trim().min(1, "请填写显示名").max(64),
  password: z.string().max(128).optional(),
  role: z.enum(["admin", "user"]).optional(),
  permissions: permissionsPatchSchema.optional(),
});

export const updateUserSchema = z.object({
  displayName: z.string().trim().min(1).max(64).optional(),
  status: z.enum(["active", "disabled"]).optional(),
  permissions: permissionsPatchSchema.optional(),
});

export const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  orgId: z.string().uuid().optional(),
  keyword: z.string().trim().max(64).optional(),
});
