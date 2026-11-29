import { ok, withApi } from "@/lib/api/response";
import { effectivePermissions } from "@/lib/auth/permissions";
import { requireAuth } from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const { user, org, isAdmin } = await requireAuth();
  return ok({
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      orgId: user.orgId,
      mustChangePassword: user.mustChangePassword,
      permissions: effectivePermissions(user),
    },
    org: { id: org.id, name: org.name, path: org.path, depth: org.depth },
    isAdmin,
  });
});
