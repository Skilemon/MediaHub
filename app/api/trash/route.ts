import { z } from "zod";
import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { listTrash } from "@/lib/assets/trash";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(24),
});

export const GET = withApi(async (req) => {
  const ctx = await requireAuth();
  const url = new URL(req.url);
  const params = querySchema.parse({
    page: url.searchParams.get("page") ?? undefined,
    pageSize: url.searchParams.get("pageSize") ?? undefined,
  });
  return ok(await listTrash(ctx, params));
});
