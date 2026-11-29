import { ok, withApi } from "@/lib/api/response";
import { clearAuthCookies } from "@/lib/auth/cookies";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withApi(async () => {
  const res = ok(null);
  clearAuthCookies(res);
  return res;
});
