import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { reanalyzeAsset } from "@/lib/assets/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withApi<{ id: string }>(async (_req, ctx) => {
  const auth = await requireAuth();
  const { id } = await ctx.params;
  return ok(await reanalyzeAsset(auth, id));
});
