import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { updateOrgSchema } from "@/lib/org/schema";
import { updateOrg } from "@/lib/org/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = withApi<{ id: string }>(async (req, ctx) => {
  const auth = await requireAuth();
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const input = updateOrgSchema.parse(body);
  return ok(await updateOrg(auth, id, input));
});
