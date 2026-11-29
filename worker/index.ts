import { loadEnvFiles } from "@/lib/env";

loadEnvFiles();

import { getConfig } from "@/lib/config";
import { closeDb } from "@/lib/db";
import { processAnalysisJob, recoverQueuedJobs } from "@/lib/pipeline/process";
import { runCleanup } from "@/lib/pipeline/cleanup";
import { ANALYZE_QUEUE, closeBoss, getBoss } from "@/lib/queue";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForInitialization(): Promise<void> {
  for (;;) {
    try {
      const cfg = getConfig();
      if (cfg.initialized) return;
    } catch {
      // config not ready yet
    }
    console.log("[worker] waiting for system initialization…");
    await sleep(5000);
  }
}

async function main() {
  await waitForInitialization();
  const cfg = getConfig();
  console.log(
    `[worker] starting (transcode=${cfg.transcode.enabled ? "on" : "off"}, concurrency=${cfg.transcode.concurrency})`,
  );

  const boss = await getBoss();
  await boss.work(ANALYZE_QUEUE, async (jobs) => {
    for (const job of jobs) {
      const data = job.data as { blobId?: string; jobId?: string };
      if (!data?.blobId || !data?.jobId) {
        console.warn("[worker] invalid job payload", job.data);
        continue;
      }
      console.log(
        `[worker] job ${job.id} blob=${data.blobId} attempt=${job.retryCount + 1}`,
      );
      try {
        await processAnalysisJob(data.blobId, data.jobId, {
          signal: job.signal,
          attempt: job.retryCount,
        });
        console.log(`[worker] job ${job.id} done`);
      } catch (error) {
        console.error(`[worker] job ${job.id} failed`, (error as Error).message);
        throw error;
      }
    }
  });

  setTimeout(() => {
    recoverQueuedJobs()
      .then((count) => {
        if (count > 0) console.log(`[worker] recovered ${count} queued jobs`);
      })
      .catch((error) => console.error("[worker] recovery failed", error));
  }, 2000);

  const recoverTimer = setInterval(() => {
    recoverQueuedJobs().catch((error) =>
      console.error("[worker] recovery failed", error),
    );
  }, 5 * 60_000);

  const cleanupTimer = setInterval(() => {
    runCleanup()
      .then((stats) => console.log("[worker] cleanup", stats))
      .catch((error) => console.error("[worker] cleanup failed", error));
  }, 6 * 3600_000);

  const shutdown = async (signal: string) => {
    console.log(`[worker] received ${signal}, shutting down…`);
    clearInterval(recoverTimer);
    clearInterval(cleanupTimer);
    await boss.stop({ close: true }).catch(() => undefined);
    await closeBoss().catch(() => undefined);
    await closeDb().catch(() => undefined);
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((error) => {
  console.error("[worker] fatal", error);
  process.exit(1);
});
