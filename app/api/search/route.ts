import { z } from "zod";
import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { searchAssets } from "@/lib/search/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  q: z.string().trim().min(1, "请输入搜索内容").max(200),
  from: z.string().optional(),
  to: z.string().optional(),
  kind: z.enum(["image", "video"]).optional(),
  uploaderId: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

export const POST = withApi(async (req) => {
  const ctx = await requireAuth();
  const input = schema.parse(await req.json().catch(() => null));
  return ok(await searchAssets(ctx, input));
});
