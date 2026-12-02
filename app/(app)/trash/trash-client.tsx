"use client";

import { useCallback, useEffect, useState } from "react";
import { Film, Image as ImageIcon, Loader2, RotateCcw, Trash2, XCircle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/client/api";
import { formatBytes } from "@/lib/utils";

type TrashItem = {
  id: string;
  originalName: string;
  kind: "image" | "video";
  size: number;
  deletedAt: string;
  daysLeft: number;
  uploader: { id: string; displayName: string };
  org: { id: string; name: string };
  thumbUrl: string | null;
  posterUrl: string | null;
};

type TrashResponse = {
  items: TrashItem[];
  total: number;
  totalSize: number;
  page: number;
  pageSize: number;
  retentionDays: number;
};

const PAGE_SIZE = 24;

export function TrashClient() {
  const [data, setData] = useState<TrashResponse | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"restore" | "purge" | "empty" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (targetPage: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(
        `/api/trash?page=${targetPage}&pageSize=${PAGE_SIZE}`,
      );
      const json = await res.json();
      if (!res.ok || json.code !== 0) throw new Error(json.message);
      const next = json.data as TrashResponse;
      // The last page can empty out after restoring or purging; step back.
      if (next.items.length === 0 && targetPage > 1) {
        await load(targetPage - 1);
        return;
      }
      setData(next);
      setSelected(new Set());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(1);
  }, [load]);

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const allSelected = items.length > 0 && selected.size === items.length;

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(items.map((item) => item.id)));
  }

  function toggleOne(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function run(
    action: "restore" | "purge" | "empty",
    confirmText: string,
    request: () => Promise<Response>,
  ) {
    if (!window.confirm(confirmText)) return;
    setBusy(action);
    setError(null);
    try {
      const res = await request();
      const json = await res.json();
      if (!res.ok || json.code !== 0) throw new Error(json.message);
      await load(data?.page ?? 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function restore() {
    const ids = [...selected];
    void run(
      "restore",
      `确定恢复选中的 ${ids.length} 个媒体？恢复后将重新出现在媒体库中。`,
      () =>
        apiFetch("/api/trash/restore", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ids }),
        }),
    );
  }

  function purge() {
    const ids = [...selected];
    void run(
      "purge",
      `确定永久删除选中的 ${ids.length} 个媒体？文件将被立即清除，此操作不可撤销。`,
      () =>
        apiFetch("/api/trash/purge", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ids }),
        }),
    );
  }

  function emptyAll() {
    void run(
      "empty",
      `确定清空回收站？其中的 ${total} 个媒体将被永久删除，此操作不可撤销。`,
      () =>
        apiFetch("/api/trash/purge", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ all: true }),
        }),
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">回收站</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            共 {total} 个媒体 · 占用 {formatBytes(data?.totalSize ?? 0)} · 删除后保留{" "}
            {data?.retentionDays ?? 30} 天，到期自动清除
          </p>
        </div>
        <Button
          variant="outline"
          onClick={emptyAll}
          disabled={total === 0 || busy !== null}
        >
          {busy === "empty" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <XCircle className="h-4 w-4" />
          )}
          清空回收站
        </Button>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-background px-3 py-2">
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4 accent-zinc-900"
            checked={allSelected}
            onChange={toggleAll}
            disabled={items.length === 0}
          />
          全选本页
        </label>
        <span className="text-sm text-muted-foreground">
          已选 {selected.size} 个
        </span>
        <div className="ml-auto flex gap-2">
          <Button
            variant="outline"
            onClick={restore}
            disabled={selected.size === 0 || busy !== null}
          >
            {busy === "restore" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RotateCcw className="h-4 w-4" />
            )}
            恢复选中
          </Button>
          <Button
            variant="destructive"
            onClick={purge}
            disabled={selected.size === 0 || busy !== null}
          >
            {busy === "purge" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Trash2 className="h-4 w-4" />
            )}
            永久删除选中
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex h-60 items-center justify-center text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          加载中…
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-dashed bg-background p-14 text-center">
          <Trash2 className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 text-sm text-muted-foreground">回收站是空的</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-background">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-10 px-3 py-2" />
                <th className="px-3 py-2 font-medium">媒体</th>
                <th className="px-3 py-2 font-medium">上传者</th>
                <th className="px-3 py-2 font-medium">所属组织</th>
                <th className="px-3 py-2 font-medium">删除时间</th>
                <th className="px-3 py-2 font-medium">剩余保留</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-b last:border-0">
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-zinc-900"
                      checked={selected.has(item.id)}
                      onChange={() => toggleOne(item.id)}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-3">
                      <div className="h-12 w-12 shrink-0 overflow-hidden rounded bg-muted">
                        {item.kind === "video" && item.posterUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.posterUrl}
                            alt={item.originalName}
                            className="h-full w-full object-cover"
                          />
                        ) : item.thumbUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.thumbUrl}
                            alt={item.originalName}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center text-muted-foreground">
                            {item.kind === "video" ? (
                              <Film className="h-5 w-5" />
                            ) : (
                              <ImageIcon className="h-5 w-5" />
                            )}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div
                          className="max-w-[280px] truncate font-medium"
                          title={item.originalName}
                        >
                          {item.originalName}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {item.kind === "video" ? "视频" : "图片"} ·{" "}
                          {formatBytes(item.size)}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">
                    {item.uploader.displayName}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">
                    {item.org.name}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">
                    {new Date(item.deletedAt).toLocaleString("zh-CN")}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={
                        item.daysLeft <= 3
                          ? "text-destructive"
                          : "text-muted-foreground"
                      }
                    >
                      {item.daysLeft === 0
                        ? "待清理"
                        : `${item.daysLeft} 天`}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            第 {data?.page ?? 1} / {totalPages} 页
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void load((data?.page ?? 1) - 1)}
              disabled={loading || (data?.page ?? 1) <= 1}
            >
              上一页
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void load((data?.page ?? 1) + 1)}
              disabled={loading || (data?.page ?? 1) >= totalPages}
            >
              下一页
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
