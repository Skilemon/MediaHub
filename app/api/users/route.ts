import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { createUserSchema, listUsersQuerySchema } from "@/lib/org/schema";
import { createUser, listUsers } from "@/lib/org/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi(async (req) => {
  const ctx = await requireAuth();
  const url = new URL(req.url);
  const query = listUsersQuerySchema.parse({
    page: url.searchParams.get("page") ?? undefined,
    pageSize: url.searchParams.get("pageSize") ?? undefined,
    orgId: url.searchParams.get("orgId") ?? undefined,
    keyword: url.searchParams.get("keyword") ?? undefined,
  });
  return ok(await listUsers(ctx, query));
});

export const POST = withApi(async (req) => {
  const ctx = await requireAuth();
  const body = await req.json().catch(() => null);
  const input = createUserSchema.parse(body);
  return ok(await createUser(ctx, input));
});
