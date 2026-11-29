import { describe, expect, it } from "vitest";
import {
  ADMIN_PERMISSIONS,
  assertNoEscalation,
  effectivePermissions,
} from "@/lib/auth/permissions";
import type { User } from "@/lib/db/schema";

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "u1",
    username: "u1",
    passwordHash: "x",
    displayName: "U",
    orgId: "o1",
    role: "user",
    permissions: {
      canUpload: true,
      canRenameAsset: true,
      canDeleteOwnAsset: true,
      canCreateChildOrg: false,
      canCreateUser: false,
      canResetSubPassword: false,
      maxChildOrgs: 0,
      maxUsers: 1,
    },
    status: "active",
    mustChangePassword: false,
    tokenVersion: 0,
    createdBy: null,
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as User;
}

describe("permissions", () => {
  it("merges defaults with stored permissions", () => {
    const user = makeUser({ permissions: { canUpload: false } as never });
    const permissions = effectivePermissions(user);
    expect(permissions.canUpload).toBe(false);
    expect(permissions.canRenameAsset).toBe(true);
  });

  it("admin gets unbounded permissions", () => {
    const user = makeUser({ role: "admin" });
    expect(effectivePermissions(user)).toEqual(ADMIN_PERMISSIONS);
  });

  it("blocks granting permissions the actor lacks", () => {
    const actor = effectivePermissions(makeUser());
    expect(
      assertNoEscalation(actor, { canCreateChildOrg: true }),
    ).toContain("canCreateChildOrg");
  });

  it("blocks raising numeric limits", () => {
    const actor = effectivePermissions(makeUser());
    expect(assertNoEscalation(actor, { maxUsers: 5 })).toContain("maxUsers");
  });

  it("allows a subset", () => {
    const actor = effectivePermissions(makeUser());
    expect(assertNoEscalation(actor, { canUpload: true, maxUsers: 1 })).toBeNull();
  });
});
