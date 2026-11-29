import { requireAuth } from "@/lib/auth/session";
import { effectivePermissions } from "@/lib/auth/permissions";
import { OrgManager } from "./org-manager";

export const dynamic = "force-dynamic";

export default async function OrgsPage() {
  const ctx = await requireAuth();
  return (
    <OrgManager
      isAdmin={ctx.isAdmin}
      myUserId={ctx.user.id}
      myOrgId={ctx.org.id}
      myOrgName={ctx.org.name}
      myOrgPath={ctx.org.path}
      permissions={effectivePermissions(ctx.user)}
    />
  );
}
