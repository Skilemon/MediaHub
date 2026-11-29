import { redirect } from "next/navigation";
import { getOptionalAuth } from "@/lib/auth/session";
import { getConfig, isInitialized } from "@/lib/config";
import { AppShell } from "@/components/app-shell";

export const dynamic = "force-dynamic";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!isInitialized()) redirect("/setup");
  const auth = await getOptionalAuth();
  if (!auth) redirect("/login");
  const appName = getConfig().app.name;

  return (
    <AppShell
      user={{
        displayName: auth.user.displayName,
        username: auth.user.username,
        role: auth.user.role,
        mustChangePassword: auth.user.mustChangePassword,
      }}
      org={{ name: auth.org.name }}
      appName={appName}
      isAdmin={auth.isAdmin}
    >
      {children}
    </AppShell>
  );
}
