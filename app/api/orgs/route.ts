import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { createOrg, listOrgs } from "@/lib/org/service";
import { createOrgSchema } from "@/lib/org/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const ctx = await requireAuth();
  return ok({ items: await listOrgs(ctx) });
});

export const POST = withApi(async (req) => {
  const ctx = await requireAuth();
  const body = await req.json().catch(() => null);
  const input = createOrgSchema.parse(body);
  return ok(await createOrg(ctx, input));
});
