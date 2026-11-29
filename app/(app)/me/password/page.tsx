import { requireAuth } from "@/lib/auth/session";
import { ChangePasswordForm } from "./change-password-form";

export const dynamic = "force-dynamic";

export default async function ChangePasswordPage() {
  const { user } = await requireAuth();
  return (
    <div className="mx-auto max-w-md">
      <h1 className="text-2xl font-semibold tracking-tight">修改密码</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {user.mustChangePassword
          ? "这是首次登录，请设置新密码后继续使用。"
          : "修改后需要重新登录。"}
      </p>
      <ChangePasswordForm />
    </div>
  );
}
