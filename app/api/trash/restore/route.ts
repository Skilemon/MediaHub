import { z } from "zod";
import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { restoreAssets } from "@/lib/assets/trash";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(200),
});

export const POST = withApi(async (req) => {
  const ctx = await requireAuth();
  const body = bodySchema.parse(await req.json().catch(() => null));
  return ok(await restoreAssets(ctx, body.ids));
});
