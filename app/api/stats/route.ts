import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { getStats } from "@/lib/assets/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const ctx = await requireAuth();
  return ok(await getStats(ctx));
});
