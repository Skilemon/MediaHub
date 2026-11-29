"use client";

import { apiFetch } from "@/lib/client/api";

import { useState } from "react";
import Link from "next/link";
import { Loader2, Search } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDuration } from "@/lib/utils";

type SearchItem = {
  asset: {
    id: string;
    kind: "image" | "video";
    originalName: string;
    aiTitle: string | null;
    aiTags: string[];
    thumbUrl: string | null;
    posterUrl: string | null;
    duration: number | null;
    uploadedAt: string;
    uploader: { displayName: string };
  };
  score: number;
  snippet: string;
  matchedTags: string[];
};

type SearchResult = {
  parsed: {
    keywords: string[];
    kind: "image" | "video" | null;
    from: string | null;
    to: string | null;
    orgNames?: string[];
  };
  items: SearchItem[];
  total: number;
  tookMs: number;
};

const EXAMPLES = [
  "上个月在海边拍的日落视频",
  "带人物的照片",
  "最近一周 测试",
];

export function SearchClient() {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"" | "image" | "video">("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(query: string) {
    const text = query.trim();
    if (!text) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch("/api/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ q: text, ...(kind ? { kind } : {}) }),
      });
      const json = await res.json();
      if (!res.ok || json.code !== 0) throw new Error(json.message || "搜索失败");
      setResult(json.data as SearchResult);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">智能搜索</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          用一句话描述你记得的内容，支持时间、类型与关键词
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(q);
        }}
        className="flex flex-col gap-2 sm:flex-row"
      >
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="例如：上个月在海边拍的日落视频"
            className="h-11 pl-9"
            autoFocus
          />
        </div>
        <select
          className="h-11 rounded-md border border-input bg-background px-3 text-sm"
          value={kind}
          onChange={(e) => setKind(e.target.value as "" | "image" | "video")}
        >
          <option value="">全部类型</option>
          <option value="image">图片</option>
          <option value="video">视频</option>
        </select>
        <Button type="submit" className="h-11" disabled={loading || !q.trim()}>
          {loading && <Loader2 className="h-4 w-4 animate-spin" />}
          搜索
        </Button>
      </form>

      {!result && !loading && (
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>试试：</span>
          {EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => {
                setQ(example);
                void run(example);
              }}
              className="rounded-full border px-3 py-1 text-xs hover:bg-muted"
            >
              {example}
            </button>
          ))}
        </div>
      )}

      {error && (
        <Alert variant="destructive" className="mt-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {result && (
        <div className="mt-6">
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>找到 {result.total} 个结果</span>
            <span>·</span>
            <span>{result.tookMs} ms</span>
            {result.parsed.keywords.length > 0 && (
              <>
                <span>·</span>
                <span>关键词：</span>
                {result.parsed.keywords.map((keyword) => (
                  <Badge key={keyword} variant="secondary">
                    {keyword}
                  </Badge>
                ))}
              </>
            )}
            {result.parsed.kind && (
              <Badge variant="outline">
                {result.parsed.kind === "video" ? "视频" : "图片"}
              </Badge>
            )}
            {result.parsed.orgNames?.map((name) => (
              <Badge key={name} variant="outline">
                组织：{name}
              </Badge>
            ))}
            {result.parsed.from && (
              <Badge variant="outline">
                {new Date(result.parsed.from).toLocaleDateString("zh-CN")} 起
              </Badge>
            )}
          </div>

          {result.items.length === 0 ? (
            <div className="rounded-lg border border-dashed bg-background p-12 text-center text-sm text-muted-foreground">
              没有找到匹配的媒体，换个说法试试
            </div>
          ) : (
            <div className="space-y-3">
              {result.items.map((item) => (
                <Link
                  key={item.asset.id}
                  href={`/library/${item.asset.id}`}
                  className="flex gap-4 rounded-lg border bg-background p-3 transition-shadow hover:shadow-md"
                >
                  <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-md bg-muted">
                    {item.asset.thumbUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={item.asset.thumbUrl}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center text-[10px] text-muted-foreground">
                        无预览
                      </div>
                    )}
                    {item.asset.kind === "video" && (
                      <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 py-0.5 text-[10px] text-white">
                        {formatDuration(item.asset.duration)}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <div className="truncate font-medium">
                        {item.asset.aiTitle ?? item.asset.originalName}
                      </div>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        匹配度 {(item.score * 100).toFixed(0)}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                      {item.snippet}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {item.matchedTags.slice(0, 4).map((tag) => (
                        <Badge key={tag} variant="secondary" className="text-[10px]">
                          {tag}
                        </Badge>
                      ))}
                      <span className="ml-auto text-[11px] text-muted-foreground">
                        {item.asset.uploader.displayName} ·{" "}
                        {new Date(item.asset.uploadedAt).toLocaleDateString("zh-CN")}
                      </span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
