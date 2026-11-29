import Link from "next/link";
import { ArrowRight, HardDrive, Images, UploadCloud, Video } from "lucide-react";
import { requireAuth } from "@/lib/auth/session";
import { getStats, listAssets } from "@/lib/assets/service";
import { formatBytes, formatDuration } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const ctx = await requireAuth();
  const [stats, recent] = await Promise.all([
    getStats(ctx),
    listAssets(ctx, { page: 1, pageSize: 6 }),
  ]);

  const cards = [
    {
      label: "媒体总数",
      value: stats.assetCount.toLocaleString("zh-CN"),
      icon: Images,
    },
    {
      label: "存储用量",
      value: formatBytes(stats.storageUsed),
      icon: HardDrive,
    },
    {
      label: "今日上传",
      value: stats.todayUploads.toLocaleString("zh-CN"),
      icon: UploadCloud,
    },
    {
      label: "处理中 / 失败",
      value: `${stats.processingCount} / ${stats.failedCount}`,
      icon: Video,
    },
  ];

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight">
          你好，{ctx.user.displayName}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {ctx.org.name} · {ctx.isAdmin ? "系统管理员" : "组织成员"}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((item) => {
          const Icon = item.icon;
          return (
            <div key={item.label} className="rounded-lg border bg-background p-5">
              <div className="flex items-center justify-between text-sm text-muted-foreground">
                {item.label}
                <Icon className="h-4 w-4" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight">
                {item.value}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-8 flex items-center justify-between">
        <h2 className="text-sm font-medium">最近上传</h2>
        <Link
          href="/library"
          className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          查看全部 <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {recent.items.length === 0 ? (
        <div className="mt-3 rounded-lg border border-dashed bg-background p-10 text-center">
          <UploadCloud className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 text-sm text-muted-foreground">
            还没有媒体，去上传第一张图片或视频吧
          </p>
          <Link
            href="/upload"
            className="mt-4 inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
          >
            去上传
          </Link>
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          {recent.items.map((item) => (
            <Link
              key={item.id}
              href={`/library/${item.id}`}
              className="group overflow-hidden rounded-lg border bg-background"
            >
              <div className="relative aspect-square bg-muted">
                {item.thumbUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={item.thumbUrl}
                    alt={item.aiTitle ?? item.originalName}
                    className="h-full w-full object-cover transition-transform group-hover:scale-105"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                    {item.status === "ready" ? "无预览" : "处理中"}
                  </div>
                )}
                {item.kind === "video" && (
                  <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
                    {formatDuration(item.duration)}
                  </span>
                )}
              </div>
              <div className="p-2.5">
                <div className="truncate text-xs font-medium">
                  {item.aiTitle ?? item.originalName}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                  {new Date(item.uploadedAt).toLocaleDateString("zh-CN")}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
