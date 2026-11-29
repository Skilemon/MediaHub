import type { Metadata } from "next";
import { getConfig } from "@/lib/config";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  let title = "MediaHub";
  try {
    const cfg = getConfig();
    if (cfg.app.name) title = cfg.app.name;
  } catch {
    // 未初始化时使用默认标题
  }
  return {
    title,
    description: "自托管数字媒体管理：上传、AI 分析、按时间归档、一句话检索",
  };
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">
        {children}
      </body>
    </html>
  );
}
