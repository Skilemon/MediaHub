"use client";

import { apiFetch } from "@/lib/client/api";

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  FileVideo,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  UploadCloud,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn, formatBytes } from "@/lib/utils";

type ItemStatus =
  | "queued"
  | "uploading"
  | "processing"
  | "ready"
  | "failed";

type Item = {
  id: string;
  file: File;
  kind: "image" | "video";
  status: ItemStatus;
  progress: number;
  error?: string;
  assetId?: string;
};

const IMAGE_RE = /\.(jpe?g|png|webp|gif|heic|heif|tiff?|avif|bmp|dng|cr2|cr3|nef|arw|raf|orf|rw2)$/i;
const VIDEO_RE = /\.(mp4|m4v|mov|mkv|webm|avi|ts|mts|m2ts|flv|wmv|mpg|mpeg|3gp|ogv)$/i;

function kindOf(name: string): "image" | "video" | null {
  if (IMAGE_RE.test(name)) return "image";
  if (VIDEO_RE.test(name)) return "video";
  return null;
}

export function UploadClient({
  maxImageSize,
  maxVideoSize,
  concurrency,
}: {
  maxImageSize: number;
  maxVideoSize: number;
  concurrency: number;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const queueRef = useRef<Array<{ id: string; file: File }>>([]);
  const runningRef = useRef(0);
  const itemsRef = useRef<Item[]>([]);
  const sourcesRef = useRef<Map<string, EventSource>>(new Map());

  const update = useCallback((id: string, patch: Partial<Item>) => {
    setItems((prev) => {
      const next = prev.map((item) => (item.id === id ? { ...item, ...patch } : item));
      itemsRef.current = next;
      return next;
    });
  }, []);

  const subscribeJob = useCallback(
    (itemId: string, jobId: string, baseProgress: number) => {
      const source = new EventSource(`/api/jobs/${jobId}/stream`);
      sourcesRef.current.set(itemId, source);

      source.addEventListener("progress", (event) => {
        const data = JSON.parse((event as MessageEvent).data) as {
          progress: number;
          stage: string;
        };
        update(itemId, {
          status: "processing",
          progress: baseProgress + Math.round((data.progress / 100) * (100 - baseProgress)),
        });
      });

      source.addEventListener("done", () => {
        update(itemId, { status: "ready", progress: 100 });
        source.close();
        sourcesRef.current.delete(itemId);
      });

      source.addEventListener("error", (event) => {
        const raw = (event as MessageEvent).data;
        if (!raw) {
          source.close();
          sourcesRef.current.delete(itemId);
          return;
        }
        const data = JSON.parse(raw) as { message?: string };
        update(itemId, {
          status: "failed",
          error: data.message || "分析失败",
        });
        source.close();
        sourcesRef.current.delete(itemId);
      });
    },
    [update],
  );

  const uploadOne = useCallback(
    async (itemId: string, file: File) => {
      update(itemId, { status: "uploading", progress: 1, error: undefined });
      try {
        const initRes = await apiFetch("/api/uploads/init", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ fileName: file.name, size: file.size, mime: file.type }),
        });
        const init = await initRes.json();
        if (!initRes.ok || init.code !== 0) throw new Error(init.message);
        const { uploadId, chunkSize, totalChunks } = init.data as {
          uploadId: string;
          chunkSize: number;
          totalChunks: number;
        };

        for (let index = 0; index < totalChunks; index += 1) {
          const start = index * chunkSize;
          const end = Math.min(file.size, start + chunkSize);
          const chunk = file.slice(start, end);
          const res = await apiFetch(
            `/api/uploads/chunk?uploadId=${uploadId}&index=${index}`,
            { method: "PUT", body: chunk },
          );
          const json = await res.json();
          if (!res.ok || json.code !== 0) throw new Error(json.message);
          update(itemId, {
            progress: Math.round(((index + 1) / totalChunks) * 90),
          });
        }

        const doneRes = await apiFetch("/api/uploads/complete", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ uploadId }),
        });
        const done = await doneRes.json();
        if (!doneRes.ok || done.code !== 0) throw new Error(done.message);

        const { assetId, status, jobId } = done.data as {
          assetId: string;
          status: string;
          jobId: string | null;
        };
        if (status === "ready" || !jobId) {
          update(itemId, { status: "ready", progress: 100, assetId });
          return;
        }
        update(itemId, { status: "processing", progress: 92, assetId });
        subscribeJob(itemId, jobId, 92);
      } catch (error) {
        update(itemId, {
          status: "failed",
          error: (error as Error).message,
          progress: 0,
        });
      }
    },
    [subscribeJob, update],
  );

  const pump = useCallback(() => {
    while (runningRef.current < concurrency && queueRef.current.length > 0) {
      const job = queueRef.current.shift()!;
      runningRef.current += 1;
      void uploadOne(job.id, job.file).finally(() => {
        runningRef.current -= 1;
        pump();
      });
    }
  }, [concurrency, uploadOne]);

  const addFiles = useCallback(
    (files: FileList | File[]) => {
      const next: Item[] = [];
      for (const file of Array.from(files)) {
        const kind = kindOf(file.name);
        if (!kind) continue;
        const limit = kind === "image" ? maxImageSize : maxVideoSize;
        if (file.size > limit) {
          next.push({
            id: crypto.randomUUID(),
            file,
            kind,
            status: "failed",
            progress: 0,
            error: `文件超过 ${formatBytes(limit)} 上限`,
          });
          continue;
        }
        const item: Item = {
          id: crypto.randomUUID(),
          file,
          kind,
          status: "queued",
          progress: 0,
        };
        next.push(item);
        queueRef.current.push({ id: item.id, file });
      }
      if (next.length === 0) return;
      setItems((prev) => {
        const merged = [...next, ...prev];
        itemsRef.current = merged;
        return merged;
      });
      pump();
    },
    [maxImageSize, maxVideoSize, pump],
  );

  function retry(item: Item) {
    queueRef.current.push({ id: item.id, file: item.file });
    update(item.id, { status: "queued", progress: 0, error: undefined });
    pump();
  }

  const active = items.filter(
    (item) => item.status === "queued" || item.status === "uploading" || item.status === "processing",
  ).length;

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">上传</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            图片 ≤ {formatBytes(maxImageSize)}，视频 ≤ {formatBytes(maxVideoSize)}，支持断点续传
          </p>
        </div>
        <Link
          href="/library"
          className="text-sm text-muted-foreground hover:text-foreground"
        >
          前往媒体库 →
        </Link>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          addFiles(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed bg-background px-6 py-14 text-center transition-colors",
          dragging ? "border-primary bg-muted/50" : "border-border hover:bg-muted/30",
        )}
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted">
          <UploadCloud className="h-6 w-6" />
        </div>
        <p className="mt-4 text-sm font-medium">拖拽文件到这里，或点击选择</p>
        <p className="mt-1 text-xs text-muted-foreground">
          支持常见图片与视频格式；RAW 也可上传
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          accept="image/*,video/*,.dng,.cr2,.cr3,.nef,.arw,.raf,.orf,.rw2"
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {items.length > 0 && (
        <div className="mt-6">
          <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
            <span>共 {items.length} 个文件</span>
            <span>{active > 0 ? `${active} 个进行中` : "全部完成"}</span>
          </div>
          <div className="space-y-2">
            {items.map((item) => (
              <div
                key={item.id}
                className="rounded-lg border bg-background p-3"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-muted">
                    {item.kind === "video" ? (
                      <FileVideo className="h-4 w-4" />
                    ) : (
                      <ImageIcon className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-3">
                      <div className="truncate text-sm">{item.file.name}</div>
                      <div className="shrink-0 text-xs text-muted-foreground">
                        {formatBytes(item.file.size)}
                      </div>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn(
                          "h-full rounded-full transition-all",
                          item.status === "failed" ? "bg-destructive" : "bg-primary",
                        )}
                        style={{ width: `${item.progress}%` }}
                      />
                    </div>
                    <div className="mt-1 flex items-center justify-between text-xs">
                      <span
                        className={cn(
                          "flex items-center gap-1",
                          item.status === "failed"
                            ? "text-destructive"
                            : item.status === "ready"
                              ? "text-emerald-600"
                              : "text-muted-foreground",
                        )}
                      >
                        {item.status === "uploading" && (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        )}
                        {item.status === "processing" && (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        )}
                        {item.status === "ready" && <CheckCircle2 className="h-3 w-3" />}
                        {item.status === "failed" && <XCircle className="h-3 w-3" />}
                        {item.status === "queued" && "排队中"}
                        {item.status === "uploading" && `上传 ${item.progress}%`}
                        {item.status === "processing" && `AI 分析 ${item.progress}%`}
                        {item.status === "ready" && "完成"}
                        {item.status === "failed" && (item.error ?? "失败")}
                      </span>
                      <span className="flex items-center gap-2">
                        {item.status === "ready" && item.assetId && (
                          <Link
                            href={`/library/${item.assetId}`}
                            className="text-primary hover:underline"
                          >
                            查看
                          </Link>
                        )}
                        {item.status === "failed" && (
                          <button
                            type="button"
                            onClick={() => retry(item)}
                            className="flex items-center gap-1 text-primary hover:underline"
                          >
                            <RotateCcw className="h-3 w-3" />
                            重试
                          </button>
                        )}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 flex justify-end">
            <Button asChild variant="outline">
              <Link href="/library">前往媒体库</Link>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
