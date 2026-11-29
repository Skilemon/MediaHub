import {
  DEFAULT_USER_PERMISSIONS,
  type User,
  type UserPermissions,
} from "@/lib/db/schema";

export const ADMIN_PERMISSIONS: UserPermissions = {
  canUpload: true,
  canRenameAsset: true,
  canDeleteOwnAsset: true,
  canCreateChildOrg: true,
  canCreateUser: true,
  canResetSubPassword: true,
  maxChildOrgs: Number.MAX_SAFE_INTEGER,
  maxUsers: Number.MAX_SAFE_INTEGER,
};

export function effectivePermissions(user: User): UserPermissions {
  if (user.role === "admin") return ADMIN_PERMISSIONS;
  return {
    ...DEFAULT_USER_PERMISSIONS,
    ...(user.permissions ?? {}),
  };
}

/** Ensure granted permissions are a subset of the actor's own permissions. */
export function assertNoEscalation(
  actor: UserPermissions,
  requested: Partial<UserPermissions>,
  options: { allowUnbounded?: boolean } = {},
): string | null {
  if (options.allowUnbounded) return null;
  const booleanKeys: (keyof UserPermissions)[] = [
    "canUpload",
    "canRenameAsset",
    "canDeleteOwnAsset",
    "canCreateChildOrg",
    "canCreateUser",
    "canResetSubPassword",
  ];
  for (const key of booleanKeys) {
    const value = requested[key];
    if (typeof value === "boolean" && value && !actor[key]) {
      return `不能授予自己不具备的权限：${key}`;
    }
  }
  if (
    typeof requested.maxChildOrgs === "number" &&
    requested.maxChildOrgs > actor.maxChildOrgs
  ) {
    return "maxChildOrgs 超过自身上限";
  }
  if (
    typeof requested.maxUsers === "number" &&
    requested.maxUsers > actor.maxUsers
  ) {
    return "maxUsers 超过自身上限";
  }
  return null;
}
