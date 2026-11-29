import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { updateUserSchema } from "@/lib/org/schema";
import { updateUser } from "@/lib/org/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = withApi<{ id: string }>(async (req, ctx) => {
  const auth = await requireAuth();
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const input = updateUserSchema.parse(body);
  return ok(await updateUser(auth, id, input));
});
