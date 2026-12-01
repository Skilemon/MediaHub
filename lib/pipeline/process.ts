import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import sharp from "sharp";
import {
  analyzeFrame,
  buildSearchText,
  embedText,
  mergeVideoAnalyses,
  type MediaAnalysis,
  type Usage,
} from "@/lib/ai/client";
import { getConfig, getTmpRoot } from "@/lib/config";
import type { AppConfig } from "@/lib/config/schema";
import { getDb } from "@/lib/db";
import { assets, blobs, jobs, type Blob } from "@/lib/db/schema";
import { prepareImageArtifacts } from "@/lib/media/image";
import { extensionOf } from "@/lib/media/kind";
import { probeImage, probeVideo } from "@/lib/media/probe";
import { extractStill, planFrames, transcodeToProxy } from "@/lib/media/video";
import {
  buildArtifactKey,
  mediaAbs,
  removeFile,
} from "@/lib/storage/local";

type MediaResult = {
  analysis: MediaAnalysis;
  width: number | null;
  height: number | null;
  duration: number | null;
  displayKey: string | null;
  thumbKey: string | null;
  posterKey: string | null;
  proxyKey: string | null;
  capturedAt: Date | null;
  meta: Record<string, unknown>;
  usage: Usage[];
};

function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

async function updateJob(
  jobId: string,
  patch: {
    stage?: string;
    status?: "pending" | "running" | "done" | "failed";
    progress?: number;
    error?: string | null;
    startedAt?: Date;
    finishedAt?: Date;
    attempts?: number;
  },
): Promise<void> {
  await getDb()
    .update(jobs)
    .set({ ...patch, heartbeatAt: new Date() })
    .where(eq(jobs.id, jobId));
}

async function processImage(
  blob: Blob,
  jobId: string,
  cfg: AppConfig,
  signal?: AbortSignal,
): Promise<MediaResult> {
  const source = mediaAbs(blob.storageKey!);
  const workDir = join(getTmpRoot(), "work", blob.id);
  await mkdir(workDir, { recursive: true });

  const ext = extensionOf(blob.storageKey!);
  await updateJob(jobId, { stage: "probe", progress: 5 });
  const probe = await probeImage(source, ext);
  if (signal?.aborted) throw new Error("任务已取消");

  const displayKey = buildArtifactKey(
    blob.orgId,
    blob.id,
    "display.webp",
    blob.createdAt,
  );
  const thumbKey = buildArtifactKey(blob.orgId, blob.id, "thumb.webp", blob.createdAt);
  const displayPath = mediaAbs(displayKey);
  const thumbPath = mediaAbs(thumbKey);
  const analysisPath = join(workDir, "analysis.jpg");
  await mkdir(dirname(displayPath), { recursive: true });

  await updateJob(jobId, { stage: "thumb", progress: 15 });
  const artifacts = await prepareImageArtifacts({
    sourcePath: source,
    ext,
    workDir,
    displayPath,
    thumbPath,
    analysisPath,
    imageMaxEdge: cfg.analysis.imageMaxEdge,
    jpegQuality: cfg.analysis.jpegQuality,
  });
  if (signal?.aborted) throw new Error("任务已取消");

  await updateJob(jobId, { stage: "analyze", progress: 40 });
  const { analysis, usage } = await analyzeFrame({
    filePath: analysisPath,
    context: `这是一张图片，MIME 类型：${blob.mime}。请分析画面内容。`,
    signal,
  });

  return {
    analysis,
    width: artifacts.width,
    height: artifacts.height,
    duration: null,
    displayKey,
    thumbKey,
    posterKey: null,
    proxyKey: null,
    capturedAt: probe.capturedAt,
    meta: {
      camera: probe.camera,
      gps: probe.gps,
      orientation: probe.orientation,
      exif: probe.raw,
    },
    usage: [usage],
  };
}

async function processVideo(
  blob: Blob,
  jobId: string,
  cfg: AppConfig,
  signal?: AbortSignal,
): Promise<MediaResult> {
  const source = mediaAbs(blob.storageKey!);
  const workDir = join(getTmpRoot(), "work", blob.id);
  const framesDir = join(workDir, "frames");
  await mkdir(framesDir, { recursive: true });

  await updateJob(jobId, { stage: "probe", progress: 2 });
  const probe = await probeVideo(source);
  if (signal?.aborted) throw new Error("任务已取消");

  let proxyKey: string | null = null;
  let analysisInput = source;
  if (cfg.transcode.enabled) {
    proxyKey = buildArtifactKey(blob.orgId, blob.id, "proxy.mp4", blob.createdAt);
    const proxyPath = mediaAbs(proxyKey);
    await mkdir(dirname(proxyPath), { recursive: true });
    await updateJob(jobId, { stage: "transcode", progress: 4 });
    await transcodeToProxy({
      input: source,
      output: proxyPath,
      duration: probe.duration,
      cfg: cfg.transcode,
      targetHeight: Math.min(
        cfg.transcode.targetHeight,
        probe.height ?? cfg.transcode.targetHeight,
      ),
      signal,
      onProgress: (percent) => {
        void updateJob(jobId, {
          stage: "transcode",
          progress: 4 + Math.round(percent * 0.51),
        });
      },
    });
    analysisInput = proxyPath;
  }

  const posterKey = buildArtifactKey(blob.orgId, blob.id, "poster.jpg", blob.createdAt);
  const thumbKey = buildArtifactKey(blob.orgId, blob.id, "thumb.webp", blob.createdAt);
  const posterPath = mediaAbs(posterKey);
  const thumbPath = mediaAbs(thumbKey);
  await mkdir(dirname(posterPath), { recursive: true });

  await updateJob(jobId, { stage: "thumb", progress: 58 });
  const posterAt = Math.min(3, Math.max(0.2, probe.duration / 2));
  await extractStill({
    input: analysisInput,
    output: posterPath,
    atSeconds: posterAt,
    maxEdge: 1280,
    quality: 2,
    signal,
  });
  await sharp(posterPath)
    .resize({ width: 480, height: 480, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 78 })
    .toFile(thumbPath);

  const plan = planFrames(probe.duration, cfg.analysis);
  const frames: Array<{ time: number; analysis: MediaAnalysis }> = [];
  const usages: Usage[] = [];
  let processed = 0;

  for (const segment of plan) {
    for (const timestamp of segment.timestamps) {
      if (signal?.aborted) throw new Error("任务已取消");
      const framePath = join(
        framesDir,
        `f_${String(processed).padStart(4, "0")}.jpg`,
      );
      await extractStill({
        input: analysisInput,
        output: framePath,
        atSeconds: timestamp,
        maxEdge: cfg.analysis.frameMaxEdge,
        quality: 3,
        signal,
      });
      const { analysis, usage } = await analyzeFrame({
        filePath: framePath,
        context: `这是视频第 ${formatClock(timestamp)}（第 ${Math.round(timestamp)} 秒）处的一帧。请只描述这一帧的画面与动作。`,
        signal,
      });
      frames.push({ time: timestamp, analysis });
      usages.push(usage);
      processed += 1;
      const total = plan.reduce((sum, s) => sum + s.timestamps.length, 0);
      await updateJob(jobId, {
        stage: "analyze",
        progress: 60 + Math.round((processed / Math.max(1, total)) * 30),
      });
    }
  }

  await updateJob(jobId, { stage: "analyze", progress: 92 });
  const merged =
    frames.length > 0
      ? await mergeVideoAnalyses({
          frames,
          duration: probe.duration,
          signal,
        })
      : {
          analysis: {
            title: "未识别内容",
            summary: "",
            category: "其他",
            tags: [],
            scene: "",
            objects: [],
            ocrText: "",
            confidence: 0,
            timeline: [],
          },
          usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        };

  const creationTime = (
    probe.raw as { format?: { tags?: { creation_time?: string } } }
  ).format?.tags?.creation_time;
  const capturedAt = creationTime ? new Date(creationTime) : null;

  return {
    analysis: merged.analysis,
    width: probe.width,
    height: probe.height,
    duration: probe.duration,
    displayKey: null,
    thumbKey,
    posterKey,
    proxyKey,
    capturedAt:
      capturedAt && !Number.isNaN(capturedAt.getTime()) ? capturedAt : null,
    meta: {
      videoCodec: probe.videoCodec,
      audioCodec: probe.audioCodec,
      fps: probe.fps,
      frames: frames.map((frame) => ({
        time: Math.round(frame.time),
        title: frame.analysis.title,
        summary: frame.analysis.summary,
      })),
      segments: plan.length,
    },
    usage: [...usages, merged.usage],
  };
}

export async function processAnalysisJob(
  blobId: string,
  jobId: string,
  options: { signal?: AbortSignal; attempt?: number } = {},
): Promise<void> {
  const db = getDb();
  const cfg = getConfig();

  const [blob] = await db.select().from(blobs).where(eq(blobs.id, blobId)).limit(1);
  if (!blob) return;
  if (blob.status === "ready") {
    await updateJob(jobId, { status: "done", progress: 100, stage: "done" });
    return;
  }
  if (!blob.storageKey) {
    throw new Error("原始文件不存在");
  }

  await db
    .update(blobs)
    .set({ status: "processing", updatedAt: new Date() })
    .where(eq(blobs.id, blobId));
  await updateJob(jobId, {
    status: "running",
    stage: "probe",
    progress: 1,
    error: null,
    startedAt: new Date(),
    attempts: (options.attempt ?? 0) + 1,
  });

  try {
    const result =
      blob.kind === "image"
        ? await processImage(blob, jobId, cfg, options.signal)
        : await processVideo(blob, jobId, cfg, options.signal);

    const searchText = buildSearchText(result.analysis);
    await updateJob(jobId, { stage: "embed", progress: 96 });
    const embedding = await embedText(searchText, options.signal);

    const totalUsage = result.usage.reduce(
      (acc, item) => ({
        promptTokens: acc.promptTokens + item.promptTokens,
        completionTokens: acc.completionTokens + item.completionTokens,
        totalTokens: acc.totalTokens + item.totalTokens,
      }),
      { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    );

    await db
      .update(blobs)
      .set({
        status: "ready",
        width: result.width,
        height: result.height,
        duration: result.duration,
        displayKey: result.displayKey,
        thumbKey: result.thumbKey,
        posterKey: result.posterKey,
        proxyKey: result.proxyKey,
        aiTitle: result.analysis.title,
        aiSummary: result.analysis.summary,
        aiCategory: result.analysis.category,
        aiTags: result.analysis.tags,
        aiMeta: {
          ...result.meta,
          timeline: result.analysis.timeline,
          confidence: result.analysis.confidence,
          scene: result.analysis.scene,
          objects: result.analysis.objects,
          ocrText: result.analysis.ocrText,
          usage: totalUsage,
        },
        searchText,
        ...(embedding ? { embedding } : {}),
        updatedAt: new Date(),
      })
      .where(eq(blobs.id, blobId));

    if (result.capturedAt) {
      await db
        .update(assets)
        .set({ capturedAt: result.capturedAt })
        .where(and(eq(assets.blobId, blobId), isNull(assets.capturedAt)));
    }

    if (!cfg.transcode.keepPlaybackProxy && result.proxyKey) {
      await removeFile(mediaAbs(result.proxyKey)).catch(() => undefined);
      await db
        .update(blobs)
        .set({ proxyKey: null })
        .where(eq(blobs.id, blobId));
    }

    await updateJob(jobId, {
      status: "done",
      stage: "done",
      progress: 100,
      finishedAt: new Date(),
      error: null,
    });
  } catch (error) {
    const message = (error as Error).message.slice(0, 2000);
    await db
      .update(blobs)
      .set({ status: "failed", updatedAt: new Date() })
      .where(eq(blobs.id, blobId));
    await updateJob(jobId, {
      status: "failed",
      error: message,
      finishedAt: new Date(),
    });
    throw error;
  }
}

export async function recoverQueuedJobs(): Promise<number> {
  const { enqueueAnalysis } = await import("@/lib/queue");
  const db = getDb();
  const rows = await db
    .select({ jobId: jobs.id, blobId: jobs.blobId })
    .from(jobs)
    .innerJoin(blobs, eq(jobs.blobId, blobs.id))
    .where(and(eq(jobs.status, "pending"), eq(blobs.status, "queued")))
    .limit(50);

  let count = 0;
  for (const row of rows) {
    await enqueueAnalysis(row.blobId, row.jobId).catch(() => undefined);
    count += 1;
  }
  return count;
}
