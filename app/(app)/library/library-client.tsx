"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  Film,
  ImageIcon,
  Loader2,
  Search,
  X,
} from "lucide-react";
import { format, subYears } from "date-fns";
import { apiFetch } from "@/lib/client/api";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn, formatDuration } from "@/lib/utils";

type Org = {
  id: string;
  name: string;
  path: string;
  depth: number;
  assetCount: number;
};

type AssetItem = {
  id: string;
  kind: "image" | "video";
  originalName: string;
  status: string;
  progress: number;
  width: number | null;
  height: number | null;
  duration: number | null;
  size: number;
  aiTitle: string | null;
  aiTags: string[];
  uploader: { id: string; displayName: string };
  uploadedAt: string;
  capturedAt: string | null;
  thumbUrl: string | null;
  posterUrl: string | null;
};

type TimeMode = "all" | "today" | "week" | "month" | "custom";

const PAGE_SIZE = 24;

function startOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function computeRange(
  mode: TimeMode,
  customFrom: string,
  customTo: string,
): { from?: string; to?: string; error?: string } {
  const now = new Date();
  if (mode === "today") {
    return { from: startOfDay(now).toISOString() };
  }
  if (mode === "week") {
    const day = now.getDay() === 0 ? 7 : now.getDay();
    return {
      from: new Date(
        startOfDay(now).getTime() - (day - 1) * 86_400_000,
      ).toISOString(),
    };
  }
  if (mode === "month") {
    return { from: new Date(now.getFullYear(), now.getMonth(), 1).toISOString() };
  }
  if (mode === "custom") {
    if (!customFrom || !customTo) {
      return { error: "请选择完整的开始与结束日期" };
    }
    const from = new Date(`${customFrom}T00:00:00`);
    const to = new Date(`${customTo}T23:59:59.999`);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      return { error: "日期格式不正确" };
    }
    if (from > to) return { error: "开始日期不能晚于结束日期" };
    if (to.getTime() - from.getTime() > 366 * 86_400_000) {
      return { error: "自定义时间范围不能超过 1 年" };
    }
    return { from: from.toISOString(), to: to.toISOString() };
  }
  return {};
}

export function LibraryClient() {
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null);
  const [items, setItems] = useState<AssetItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [kind, setKind] = useState<"" | "image" | "video">("");
  const [timeMode, setTimeMode] = useState<TimeMode>("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [q, setQ] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dateParams = useMemo(
    () => computeRange(timeMode, customFrom, customTo),
    [timeMode, customFrom, customTo],
  );

  const loadOrgs = useCallback(async () => {
    const res = await apiFetch("/api/orgs");
    const json = await res.json();
    if (!res.ok || json.code !== 0) throw new Error(json.message);
    setOrgs(json.data.items as Org[]);
  }, []);

  useEffect(() => {
    loadOrgs().catch((e) => setError((e as Error).message));
  }, [loadOrgs]);

  const load = useCallback(async () => {
    if (dateParams.error) return;
    setError(null);
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(PAGE_SIZE),
    });
    if (kind) params.set("kind", kind);
    if (q) params.set("q", q);
    if (selectedOrgId) params.set("orgId", selectedOrgId);
    if (dateParams.from) params.set("from", dateParams.from);
    if (dateParams.to) params.set("to", dateParams.to);

    const res = await apiFetch(`/api/assets?${params.toString()}`);
    const json = await res.json();
    if (!res.ok || json.code !== 0) throw new Error(json.message || "加载失败");
    setItems(json.data.items);
    setTotal(json.data.total);
  }, [page, kind, q, selectedOrgId, dateParams.from, dateParams.to, dateParams.error]);

  useEffect(() => {
    if (dateParams.error) {
      setLoading(false);
      return;
    }
    setLoading(true);
    load()
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [load, dateParams.error]);

  const hasProcessing = useMemo(
    () => items.some((item) => item.status === "queued" || item.status === "processing"),
    [items],
  );

  useEffect(() => {
    if (!hasProcessing) return;
    pollTimer.current = setTimeout(() => {
      void load();
    }, 4000);
    return () => {
      if (pollTimer.current) clearTimeout(pollTimer.current);
    };
  }, [hasProcessing, load, items]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const selectedOrg = orgs.find((org) => org.id === selectedOrgId) ?? null;

  return (
    <div className="mx-auto max-w-7xl">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">媒体库</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {selectedOrg ? `${selectedOrg.name} · ` : "全部可见资产 · "}
            共 {total} 个
          </p>
        </div>
        <Button asChild>
          <Link href="/upload">上传</Link>
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
        <aside className="h-fit rounded-lg border bg-background lg:sticky lg:top-4">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <div className="text-sm font-medium">组织</div>
            <Badge variant="secondary">{orgs.length}</Badge>
          </div>
          <div className="max-h-[60vh] overflow-auto p-2">
            <button
              type="button"
              onClick={() => {
                setSelectedOrgId(null);
                setPage(1);
              }}
              className={cn(
                "flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-sm",
                selectedOrgId === null ? "bg-muted" : "hover:bg-muted/70",
              )}
            >
              <span className="flex items-center gap-2">
                <Film className="h-4 w-4" />
                全部可见资产
              </span>
            </button>
            {orgs.map((org) => (
              <button
                key={org.id}
                type="button"
                onClick={() => {
                  setSelectedOrgId(org.id);
                  setPage(1);
                }}
                className={cn(
                  "flex w-full items-center justify-between rounded-md py-2 pr-2 text-left text-sm",
                  selectedOrgId === org.id ? "bg-muted" : "hover:bg-muted/70",
                )}
                style={{ paddingLeft: `${8 + org.depth * 14}px` }}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="truncate">{org.name}</span>
                </span>
                <span className="ml-2 shrink-0 text-xs text-muted-foreground">
                  {org.assetCount}
                </span>
              </button>
            ))}
            {orgs.length === 0 && (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                暂无可见组织
              </p>
            )}
          </div>
        </aside>

        <section className="min-w-0">
          <div className="mb-5 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <form
                className="flex min-w-[200px] flex-1 gap-2 sm:max-w-sm"
                onSubmit={(e) => {
                  e.preventDefault();
                  setQ(searchInput.trim());
                  setPage(1);
                }}
              >
                <Input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="按标题/摘要/标签筛选"
                  className="h-9"
                />
                <Button type="submit" variant="outline" size="sm" className="h-9">
                  <Search className="h-3.5 w-3.5" />
                </Button>
              </form>

              <select
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as "" | "image" | "video");
                  setPage(1);
                }}
              >
                <option value="">全部类型</option>
                <option value="image">图片</option>
                <option value="video">视频</option>
              </select>

              <select
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                value={timeMode}
                onChange={(e) => {
                  const mode = e.target.value as TimeMode;
                  setTimeMode(mode);
                  if (mode === "custom" && (!customFrom || !customTo)) {
                    setCustomFrom(format(subYears(new Date(), 1), "yyyy-MM-dd"));
                    setCustomTo(format(new Date(), "yyyy-MM-dd"));
                  }
                  setPage(1);
                }}
              >
                <option value="all">全部时间</option>
                <option value="today">今天</option>
                <option value="week">本周</option>
                <option value="month">本月</option>
                <option value="custom">自定义</option>
              </select>

              {(q || kind || timeMode !== "all" || selectedOrgId) && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-9 text-muted-foreground"
                  onClick={() => {
                    setQ("");
                    setSearchInput("");
                    setKind("");
                    setTimeMode("all");
                    setCustomFrom("");
                    setCustomTo("");
                    setSelectedOrgId(null);
                    setPage(1);
                  }}
                >
                  <X className="h-3.5 w-3.5" />
                  清除筛选
                </Button>
              )}
            </div>

            {timeMode === "custom" && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 px-3 py-2">
                <span className="text-xs text-muted-foreground">自定义时间</span>
                <DateRangePicker
                  from={customFrom}
                  to={customTo}
                  onChange={(nextFrom, nextTo) => {
                    setCustomFrom(nextFrom);
                    setCustomTo(nextTo);
                    if (!nextFrom && !nextTo) setTimeMode("all");
                    setPage(1);
                  }}
                />
                <span className="text-[11px] text-muted-foreground">最长 1 年</span>
              </div>
            )}
          </div>

          {dateParams.error && (
            <Alert variant="warning" className="mb-4">
              <AlertDescription>{dateParams.error}</AlertDescription>
            </Alert>
          )}

          {error && (
            <Alert variant="destructive" className="mb-4">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {loading && items.length === 0 ? (
            <div className="flex h-60 items-center justify-center text-sm text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              加载中…
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-lg border border-dashed bg-background p-14 text-center">
              <ImageIcon className="mx-auto h-8 w-8 text-muted-foreground" />
              <p className="mt-3 text-sm text-muted-foreground">没有找到媒体</p>
              <Button asChild variant="outline" className="mt-4">
                <Link href="/upload">上传第一个</Link>
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
              {items.map((item) => (
                <Link
                  key={item.id}
                  href={`/library/${item.id}`}
                  className="group overflow-hidden rounded-lg border bg-background transition-shadow hover:shadow-md"
                >
                  <div className="relative aspect-square overflow-hidden bg-muted">
                    {item.thumbUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={item.thumbUrl}
                        alt={item.aiTitle ?? item.originalName}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full flex-col items-center justify-center gap-2 text-muted-foreground">
                        {item.kind === "video" ? (
                          <Film className="h-7 w-7" />
                        ) : (
                          <ImageIcon className="h-7 w-7" />
                        )}
                        <span className="text-[11px]">
                          {item.status === "failed" ? "分析失败" : "处理中"}
                        </span>
                      </div>
                    )}

                    {item.status !== "ready" && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/55 text-white">
                        <Loader2 className="h-5 w-5 animate-spin" />
                        <div className="h-1 w-16 overflow-hidden rounded-full bg-white/30">
                          <div
                            className="h-full bg-white transition-all"
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>
                        <span className="text-[11px]">{item.progress}%</span>
                      </div>
                    )}

                    {item.kind === "video" && (
                      <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
                        {formatDuration(item.duration)}
                      </span>
                    )}
                  </div>
                  <div className="p-3">
                    <div className="truncate text-sm font-medium">
                      {item.aiTitle ?? item.originalName}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {item.aiTags.slice(0, 2).map((tag) => (
                        <Badge key={tag} variant="secondary" className="text-[10px]">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{item.uploader.displayName}</span>
                      <span>
                        {new Date(item.uploadedAt).toLocaleDateString("zh-CN")}
                      </span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}

          {totalPages > 1 && (
            <div className="mt-6 flex items-center justify-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1 || loading}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <span className="text-sm text-muted-foreground">
                {page} / {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages || loading}
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
