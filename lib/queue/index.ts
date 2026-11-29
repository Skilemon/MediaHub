import { PgBoss } from "pg-boss";
import { getConfig } from "@/lib/config";

export const ANALYZE_QUEUE = "media.analyze";

type BossGlobal = { __mediahubBoss?: Promise<PgBoss> };
const globalForBoss = globalThis as unknown as BossGlobal;

export function connectionString(): string {
  const db = getConfig().database;
  const auth = `${encodeURIComponent(db.user)}:${encodeURIComponent(db.password)}`;
  const ssl = db.ssl ? "?sslmode=require" : "";
  return `postgres://${auth}@${db.host}:${db.port}/${db.name}${ssl}`;
}

export function getBoss(): Promise<PgBoss> {
  if (!globalForBoss.__mediahubBoss) {
    globalForBoss.__mediahubBoss = (async () => {
      const boss = new PgBoss(connectionString());
      boss.on("error", (error: unknown) => {
        console.error("[queue] error", error);
      });
      await boss.start();
      await boss.createQueue(ANALYZE_QUEUE, {
        retryLimit: 3,
        retryDelay: 30,
        retryBackoff: true,
        expireInSeconds: 6 * 60 * 60,
      });
      return boss;
    })();
  }
  return globalForBoss.__mediahubBoss;
}

export async function enqueueAnalysis(
  blobId: string,
  jobId: string,
): Promise<void> {
  const boss = await getBoss();
  await boss.send(
    ANALYZE_QUEUE,
    { blobId, jobId },
    {
      retryLimit: 3,
      retryDelay: 30,
      retryBackoff: true,
      expireInSeconds: 6 * 60 * 60,
      singletonKey: blobId,
      priority: 0,
    },
  );
}

export async function closeBoss(): Promise<void> {
  const boss = globalForBoss.__mediahubBoss;
  if (!boss) return;
  try {
    const instance = await boss;
    await instance.stop({ close: true });
  } finally {
    globalForBoss.__mediahubBoss = undefined;
  }
}
