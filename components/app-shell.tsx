"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  HardDrive,
  Images,
  LayoutDashboard,
  LogOut,
  Search,
  Settings,
  Trash2,
  UploadCloud,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/dashboard", label: "工作台", icon: LayoutDashboard },
  { href: "/library", label: "媒体库", icon: Images },
  { href: "/upload", label: "上传", icon: UploadCloud },
  { href: "/search", label: "智能搜索", icon: Search },
  { href: "/orgs", label: "组织与用户", icon: Users },
] as const;

export function AppShell({
  user,
  org,
  appName,
  isAdmin,
  children,
}: {
  user: {
    displayName: string;
    username: string;
    role: string;
    mustChangePassword: boolean;
  };
  org: { name: string };
  appName: string;
  isAdmin: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    if (user.mustChangePassword && pathname !== "/me/password") {
      router.replace("/me/password");
    }
  }, [user.mustChangePassword, pathname, router]);

  useEffect(() => {
    const timer = setInterval(() => {
      fetch("/api/auth/refresh", { method: "POST" }).catch(() => undefined);
    }, 10 * 60_000);
    return () => clearInterval(timer);
  }, []);

  async function logout() {
    setLoggingOut(true);
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.href = "/login";
  }

  return (
    <div className="flex min-h-screen bg-muted/20">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r bg-background md:flex">
        <div className="flex h-16 items-center gap-2.5 border-b px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-950 text-white">
            <HardDrive className="h-4 w-4" />
          </div>
          <div className="leading-tight">
            <div className="truncate text-sm font-semibold" title={appName}>{appName}</div>
            <div className="text-[11px] text-muted-foreground">{org.name}</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV.map((item) => {
            const Icon = item.icon;
            const active =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
                  active
                    ? "bg-zinc-950 text-white"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}
          {isAdmin && (
            <>
              <Link
                href="/trash"
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
                  pathname.startsWith("/trash")
                    ? "bg-zinc-950 text-white"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Trash2 className="h-4 w-4" />
                回收站
              </Link>
              <Link
                href="/settings"
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
                  pathname.startsWith("/settings")
                    ? "bg-zinc-950 text-white"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Settings className="h-4 w-4" />
                系统设置
              </Link>
            </>
          )}
        </nav>

        <div className="border-t p-3">
          <div className="mb-2 flex items-center gap-2 rounded-md px-2 py-1.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-xs font-medium">
              {user.displayName.slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-sm">{user.displayName}</div>
              <div className="truncate text-[11px] text-muted-foreground">
                {user.role === "admin" ? "系统管理员" : "成员"} · {user.username}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={logout}
            disabled={loggingOut}
            className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <LogOut className="h-4 w-4" />
            退出登录
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b bg-background px-4 md:hidden">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-zinc-950 text-white">
              <HardDrive className="h-3.5 w-3.5" />
            </div>
            <span className="max-w-[60vw] truncate text-sm font-semibold">{appName}</span>
          </div>
          <button
            type="button"
            onClick={logout}
            className="text-sm text-muted-foreground"
          >
            退出
          </button>
        </header>

        {user.mustChangePassword && pathname !== "/me/password" && (
          <div className="border-b bg-amber-50 px-4 py-2 text-sm text-amber-900">
            请先修改初始密码
          </div>
        )}

        <main className="mx-auto w-full min-w-0 max-w-7xl flex-1 p-4 md:p-8">{children}</main>

        <nav className="sticky bottom-0 flex border-t bg-background md:hidden">
          {NAV.map((item) => {
            const Icon = item.icon;
            const active =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px]",
                  active ? "text-foreground" : "text-muted-foreground",
                )}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
