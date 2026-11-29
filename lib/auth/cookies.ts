import type { NextResponse } from "next/server";
import { getConfig } from "@/lib/config";

export const ACCESS_COOKIE = "mh_access";
export const REFRESH_COOKIE = "mh_refresh";

function isSecure(): boolean {
  try {
    return getConfig().app.baseUrl.startsWith("https://");
  } catch {
    return false;
  }
}

export function setAuthCookies(
  res: NextResponse,
  tokens: { access: string; refresh: string },
): void {
  const cfg = getConfig();
  res.cookies.set(ACCESS_COOKIE, tokens.access, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecure(),
    path: "/",
    maxAge: cfg.auth.accessTtlMinutes * 60,
  });
  res.cookies.set(REFRESH_COOKIE, tokens.refresh, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecure(),
    path: "/api/auth",
    maxAge: cfg.auth.refreshTtlDays * 24 * 60 * 60,
  });
}

export function clearAuthCookies(res: NextResponse): void {
  res.cookies.set(ACCESS_COOKIE, "", { path: "/", maxAge: 0 });
  res.cookies.set(REFRESH_COOKIE, "", { path: "/api/auth", maxAge: 0 });
}
