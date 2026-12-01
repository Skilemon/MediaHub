import { z } from "zod";
import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { emptyTrash, purgeTrash } from "@/lib/assets/trash";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.union([
  z.object({ ids: z.array(z.string().uuid()).min(1).max(200) }),
  z.object({ all: z.literal(true) }),
]);

export const POST = withApi(async (req) => {
  const ctx = await requireAuth();
  const body = bodySchema.parse(await req.json().catch(() => null));
  if ("all" in body) return ok(await emptyTrash(ctx));
  return ok(await purgeTrash(ctx, body.ids));
});
