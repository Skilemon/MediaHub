import { ok, withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { loadJobInScope } from "@/lib/jobs/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi<{ id: string }>(async (_req, ctx) => {
  const auth = await requireAuth();
  const { id } = await ctx.params;
  const { job } = await loadJobInScope(auth, id);
  return ok({
    id: job.id,
    blobId: job.blobId,
    stage: job.stage,
    status: job.status,
    progress: job.progress,
    error: job.error,
    attempts: job.attempts,
  });
});
