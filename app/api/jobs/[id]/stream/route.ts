import { eq } from "drizzle-orm";
import { withApi } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { jobs } from "@/lib/db/schema";
import { loadJobInScope } from "@/lib/jobs/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi<{ id: string }>(async (req, ctx) => {
  const auth = await requireAuth();
  const { id } = await ctx.params;
  await loadJobInScope(auth, id);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      let timer: ReturnType<typeof setInterval> | null = null;

      const close = () => {
        if (closed) return;
        closed = true;
        if (timer) clearInterval(timer);
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
          );
        } catch {
          close();
        }
      };

      const tick = async () => {
        try {
          const [job] = await getDb()
            .select()
            .from(jobs)
            .where(eq(jobs.id, id))
            .limit(1);
          if (!job) {
            send("error", { message: "任务不存在" });
            close();
            return;
          }
          send("progress", {
            id: job.id,
            blobId: job.blobId,
            stage: job.stage,
            status: job.status,
            progress: job.progress,
            message: job.error,
          });
          if (job.status === "done") {
            send("done", { blobId: job.blobId, status: "ready" });
            close();
          } else if (job.status === "failed") {
            send("error", {
              code: 5001,
              message: job.error ?? "分析失败",
              retryable: job.attempts < 3,
            });
            close();
          }
        } catch {
          close();
        }
      };

      timer = setInterval(tick, 1000);
      void tick();

      req.signal.addEventListener("abort", close);
      const guard = setTimeout(close, 3 * 60 * 60 * 1000);
      if (typeof guard.unref === "function") guard.unref();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
});
