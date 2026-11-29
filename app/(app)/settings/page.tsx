import Link from "next/link";
import { requireAuth } from "@/lib/auth/session";
import { SettingsClient } from "./settings-client";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const ctx = await requireAuth();
  if (!ctx.isAdmin) {
    return (
      <div className="mx-auto max-w-lg rounded-lg border bg-background p-8 text-center">
        <h1 className="text-lg font-semibold">无权访问</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          系统设置仅系统管理员可见。
        </p>
        <Link
          href="/dashboard"
          className="mt-4 inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm text-primary-foreground"
        >
          返回工作台
        </Link>
      </div>
    );
  }
  return <SettingsClient />;
}
