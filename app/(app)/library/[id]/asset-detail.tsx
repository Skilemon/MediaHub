"use client";

import { apiFetch } from "@/lib/client/api";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Download,
  Loader2,
  RefreshCw,
  Save,
  Trash2,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn, formatBytes, formatDuration } from "@/lib/utils";
import { resolveSeekSeconds } from "@/lib/media/timecode";

type AssetDetailData = {
  id: string;
  kind: "image" | "video";
  originalName: string;
  status: string;
  progress: number;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  duration: number | null;
  visibility: "org" | "private";
  uploadedAt: string;
  capturedAt: string | null;
  uploader: { id: string; displayName: string };
  org: { id: string; name: string };
  ai: {
    title: string | null;
    summary: string | null;
    category: string | null;
    tags: string[];
    meta: Record<string, unknown>;
  };
  urls: {
    original: string | null;
    display: string | null;
    thumb: string | null;
    poster: string | null;
    proxy: string | null;
  };
  job: {
    id: string;
    status: string;
    stage: string;
    progress: number;
    error: string | null;
  } | null;
  canEdit: boolean;
  canDelete: boolean;
};

function metaText(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function AssetDetail({ id }: { id: string }) {
  const router = useRouter();
  const [asset, setAsset] = useState<AssetDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [tags, setTags] = useState("");
  const [visibility, setVisibility] = useState<"org" | "private">("org");
  const [activeTime, setActiveTime] = useState<string | null>(null);
  const [seeking, setSeeking] = useState(false);
  const sourceRef = useRef<EventSource | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const seekTimerRef = useRef<number | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch(`/api/assets/${id}`);
    const json = await res.json();
    if (!res.ok || json.code !== 0) throw new Error(json.message || "加载失败");
    const data = json.data as AssetDetailData;
    setAsset(data);
    setTitle(data.ai.title ?? "");
    setSummary(data.ai.summary ?? "");
    setTags(data.ai.tags.join(", "));
    setVisibility(data.visibility);
    return data;
  }, [id]);

  const subscribe = useCallback(
    (jobId: string) => {
      sourceRef.current?.close();
      const source = new EventSource(`/api/jobs/${jobId}/stream`);
      sourceRef.current = source;
      source.addEventListener("progress", (event) => {
        const data = JSON.parse((event as MessageEvent).data) as {
          progress: number;
          status: string;
          stage: string;
        };
        setAsset((prev) =>
          prev
            ? {
                ...prev,
                status: data.status === "running" ? "processing" : prev.status,
                progress: data.progress,
              }
            : prev,
        );
      });
      source.addEventListener("done", () => {
        source.close();
        void load();
      });
      source.addEventListener("error", (event) => {
        const raw = (event as MessageEvent).data;
        if (!raw) return;
        source.close();
        const data = JSON.parse(raw) as { message?: string };
        setError(data.message ?? "分析失败");
        void load();
      });
    },
    [load],
  );

  useEffect(() => {
    setLoading(true);
    load()
      .then((data) => {
        if (
          data.job &&
          (data.job.status === "pending" || data.job.status === "running")
        ) {
          subscribe(data.job.id);
        }
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
    return () => {
      sourceRef.current?.close();
      if (seekTimerRef.current !== null) window.clearTimeout(seekTimerRef.current);
    };
  }, [load, subscribe]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/assets/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          aiTitle: title,
          aiSummary: summary,
          aiTags: tags
            .split(/[,，]/)
            .map((t) => t.trim())
            .filter(Boolean),
          visibility,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.code !== 0) throw new Error(json.message);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function reanalyze() {
    setAnalyzing(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/assets/${id}/reanalyze`, { method: "POST" });
      const json = await res.json();
      if (!res.ok || json.code !== 0) throw new Error(json.message);
      const data = await load();
      setAnalyzing(false);
      if (data.job) subscribe(data.job.id);
    } catch (e) {
      setError((e as Error).message);
      setAnalyzing(false);
    }
  }

  async function remove() {
    if (!window.confirm("删除后不可恢复，确定删除这个媒体？")) {
      return;
    }
    const res = await apiFetch(`/api/assets/${id}`, { method: "DELETE" });
    const json = await res.json();
    if (!res.ok || json.code !== 0) {
      setError(json.message);
      return;
    }
    router.push("/library");
  }

  if (loading) {
    return (
      <div className="flex h-60 items-center justify-center text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        加载中…
      </div>
    );
  }

  if (!asset) {
    return (
      <div className="mx-auto max-w-2xl">
        <Alert variant="destructive">
          <AlertDescription>{error ?? "资产不存在"}</AlertDescription>
        </Alert>
        <Button asChild variant="outline" className="mt-4">
          <Link href="/library">返回媒体库</Link>
        </Button>
      </div>
    );
  }

  const meta = asset.ai.meta as {
    timeline?: Array<{ time: string; event: string }>;
    camera?: string | null;
    fps?: number | null;
    videoCodec?: string | null;
  };
  const processing = asset.status === "queued" || asset.status === "processing";
  const videoSrc = asset.urls.proxy ?? asset.urls.original;
  const imageSrc = asset.urls.display ?? asset.urls.original;

  const seekTo = (time: string) => {
    const video = videoRef.current;
    if (!video) return;

    const seconds = resolveSeekSeconds(time, video.duration);
    if (seconds === null) return;
    setActiveTime(time);

    // 已经停在同一位置时浏览器不会再发 seeking/seeked，直接返回，
    // 否则 spinner 会因为没有事件回来而一直转。
    if (Math.abs(video.currentTime - seconds) < 0.05) return;

    setSeeking(true);
    video.currentTime = seconds;
    // seeked 正常情况下很快回来；网络断掉时可能永远不来，兜底收回 spinner。
    if (seekTimerRef.current !== null) window.clearTimeout(seekTimerRef.current);
    seekTimerRef.current = window.setTimeout(() => {
      seekTimerRef.current = null;
      setSeeking(false);
    }, 8000);

    // 详情页很长，关键时间点在视频下方，跳完看不到画面等于没跳。
    const rect = video.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > window.innerHeight) {
      video.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <Link
          href="/library"
          className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          媒体库
        </Link>
        <div className="flex items-center gap-2">
          {asset.urls.original && (
            <Button asChild variant="outline" size="sm">
              <a href={`${asset.urls.original}&download=1`}>
                <Download className="h-4 w-4" />
                下载原文件
              </a>
            </Button>
          )}
          {asset.canEdit && (
            <Button variant="outline" size="sm" onClick={reanalyze} disabled={analyzing}>
              {analyzing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              重新分析
            </Button>
          )}
          {asset.canDelete && (
            <Button variant="outline" size="sm" onClick={remove}>
              <Trash2 className="h-4 w-4" />
              删除
            </Button>
          )}
        </div>
      </div>

      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div>
          <div className="relative flex min-h-[280px] items-center justify-center overflow-hidden rounded-lg border bg-black">
            {asset.kind === "image" && imageSrc ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={imageSrc}
                alt={asset.ai.title ?? asset.originalName}
                className="max-h-[70vh] w-full object-contain"
              />
            ) : asset.kind === "video" && videoSrc ? (
              <video
                key={videoSrc}
                ref={videoRef}
                controls
                preload="metadata"
                poster={asset.urls.poster ?? undefined}
                className="max-h-[70vh] w-full bg-black"
                src={videoSrc}
                onSeeked={() => {
                  if (seekTimerRef.current !== null) {
                    window.clearTimeout(seekTimerRef.current);
                    seekTimerRef.current = null;
                  }
                  setSeeking(false);
                }}
                onError={() => setSeeking(false)}
              />
            ) : (
              <div className="py-20 text-sm text-white/70">
                {processing ? "正在生成预览…" : "暂无预览"}
              </div>
            )}
            {seeking && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/30">
                <Loader2 className="h-8 w-8 animate-spin text-white" />
              </div>
            )}
            {processing && (
              <div className="absolute inset-x-0 bottom-0 bg-black/70 px-4 py-3 text-xs text-white">
                <div className="mb-1 flex justify-between">
                  <span>
                    {asset.job?.stage === "transcode"
                      ? "转码中"
                      : asset.job?.stage === "analyze"
                        ? "AI 分析中"
                        : "处理中"}
                  </span>
                  <span>{asset.progress}%</span>
                </div>
                <div className="h-1 overflow-hidden rounded-full bg-white/20">
                  <div
                    className="h-full bg-white transition-all"
                    style={{ width: `${asset.progress}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {meta.timeline && meta.timeline.length > 0 && (
            <Card className="mt-4">
              <CardHeader className="pb-2">
                <div className="flex items-baseline justify-between gap-2">
                  <CardTitle className="text-sm">关键时间点</CardTitle>
                  <span className="text-xs text-muted-foreground">点击跳转</span>
                </div>
              </CardHeader>
              <CardContent className="space-y-0.5 text-sm">
                {meta.timeline.map((item, index) => (
                  <button
                    key={`${item.time}-${index}`}
                    type="button"
                    onClick={() => seekTo(item.time)}
                    className={cn(
                      "flex w-full gap-3 rounded px-2 py-1 text-left transition-colors hover:bg-accent",
                      activeTime === item.time && "bg-accent",
                    )}
                  >
                    <span className="w-16 shrink-0 font-mono text-xs leading-5 text-muted-foreground">
                      {item.time}
                    </span>
                    <span>{item.event}</span>
                  </button>
                ))}
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">AI 分析</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                <Badge variant="secondary">{asset.ai.category ?? "未分类"}</Badge>
                {asset.ai.tags.map((tag) => (
                  <Badge key={tag} variant="outline">
                    {tag}
                  </Badge>
                ))}
              </div>
              {asset.canEdit ? (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="title">标题</Label>
                    <Input
                      id="title"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="summary">简介</Label>
                    <textarea
                      id="summary"
                      value={summary}
                      onChange={(e) => setSummary(e.target.value)}
                      rows={6}
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="tags">标签（逗号分隔）</Label>
                    <Input
                      id="tags"
                      value={tags}
                      onChange={(e) => setTags(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="visibility">可见范围</Label>
                    <select
                      id="visibility"
                      className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={visibility}
                      onChange={(e) =>
                        setVisibility(e.target.value as "org" | "private")
                      }
                    >
                      <option value="org">组织内可见</option>
                      <option value="private">仅自己可见</option>
                    </select>
                  </div>
                  <Button onClick={save} disabled={saving} className="w-full">
                    {saving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    保存修改
                  </Button>
                </>
              ) : (
                <>
                  <div className="text-lg font-medium">
                    {asset.ai.title ?? asset.originalName}
                  </div>
                  <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                    {asset.ai.summary || "暂无简介"}
                  </p>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">文件信息</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5 text-sm">
              <Row label="原始文件名" value={asset.originalName} />
              <Row label="类型" value={asset.mime} />
              <Row
                label="尺寸"
                value={
                  asset.width && asset.height
                    ? `${asset.width} × ${asset.height}`
                    : null
                }
              />
              {asset.kind === "video" && (
                <Row label="时长" value={formatDuration(asset.duration)} />
              )}
              <Row label="大小" value={formatBytes(asset.size)} />
              <Row label="上传者" value={asset.uploader.displayName} />
              <Row label="所属组织" value={asset.org.name} />
              <Row
                label="上传时间"
                value={new Date(asset.uploadedAt).toLocaleString("zh-CN")}
              />
              {asset.capturedAt && (
                <Row
                  label="拍摄时间"
                  value={new Date(asset.capturedAt).toLocaleString("zh-CN")}
                />
              )}
              {meta.camera && <Row label="相机" value={meta.camera} />}
              {meta.videoCodec && <Row label="视频编码" value={meta.videoCodec} />}
              {metaText(meta.fps) && <Row label="帧率" value={`${meta.fps} fps`} />}
              <Row
                label="状态"
                value={
                  <span
                    className={cn(
                      asset.status === "ready"
                        ? "text-emerald-600"
                        : asset.status === "failed"
                          ? "text-destructive"
                          : "text-muted-foreground",
                    )}
                  >
                    {asset.status === "ready"
                      ? "已就绪"
                      : asset.status === "failed"
                        ? "分析失败"
                        : "处理中"}
                  </span>
                }
              />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Row({
  label,
  value,
}: {
  label: string;
  value: React.ReactNode;
}) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className="max-w-[65%] truncate text-right">{value}</span>
    </div>
  );
}
