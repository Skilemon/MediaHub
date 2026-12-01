import { redirect } from "next/navigation";
import { HardDrive, Search, Sparkles } from "lucide-react";
import { getOptionalAuth } from "@/lib/auth/session";
import { getConfig, isInitialized } from "@/lib/config";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (!isInitialized()) redirect("/setup");
  const auth = await getOptionalAuth();
  if (auth) redirect("/dashboard");
  const appName = getConfig().app.name;

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-zinc-950 p-12 text-zinc-100 lg:flex">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              "linear-gradient(to right, white 1px, transparent 1px), linear-gradient(to bottom, white 1px, transparent 1px)",
            backgroundSize: "48px 48px",
          }}
        />
        <div className="relative">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-zinc-950">
              <HardDrive className="h-5 w-5" />
            </div>
            <div>
              <div className="max-w-[220px] truncate text-lg font-semibold tracking-tight" title={appName}>{appName}</div>
              <div className="text-sm text-zinc-400">数字媒体管理系统</div>
            </div>
          </div>
        </div>

        <div className="relative max-w-md">
          <h1 className="text-3xl font-semibold leading-tight tracking-tight">
            上传、理解、归档，
            <br />
            然后用一句话找回来。
          </h1>
          <ul className="mt-8 space-y-4 text-sm text-zinc-300">
            <li className="flex items-start gap-3">
              <Sparkles className="mt-0.5 h-4 w-4 text-zinc-100" />
              AI 自动生成标题、摘要与标签，视频按段落多次分析
            </li>
            <li className="flex items-start gap-3">
              <Search className="mt-0.5 h-4 w-4 text-zinc-100" />
              语义 + 关键词混合检索，支持时间、类型、上传人筛选
            </li>
            <li className="flex items-start gap-3">
              <HardDrive className="mt-0.5 h-4 w-4 text-zinc-100" />
              原片按上传时间落盘，转码代理随取随播
            </li>
          </ul>
        </div>

        <div className="relative text-xs text-zinc-500">
          组织树权限 · 本地存储 · 自托管
        </div>
      </div>

      <div className="flex items-center justify-center bg-background px-4 py-12">
        <LoginForm appName={appName} />
      </div>
    </div>
  );
}
