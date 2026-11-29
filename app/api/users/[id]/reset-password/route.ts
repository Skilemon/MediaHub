import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { resetUserPassword } from "@/lib/org/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withApi<{ id: string }>(async (_req, ctx) => {
  const auth = await requireAuth();
  const { id } = await ctx.params;
  return ok(await resetUserPassword(auth, id));
});
