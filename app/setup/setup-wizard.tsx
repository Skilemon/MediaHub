"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
  Loader2,
  ShieldCheck,
  Sparkles,
  UserRound,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

type Probe = {
  ok: boolean;
  error: string | null;
  databaseExists: boolean;
  canCreateDatabase: boolean;
  serverVersion: string | null;
  extensions: { vector: string | null; pg_trgm: string | null; citext: string | null };
  canCreateExtensions: boolean;
  existingTables: string[];
  hasExistingData: boolean;
};

type ApiResponse<T> = { code: number; message: string; data: T };

const STEPS = [
  { id: 1, title: "数据库", icon: Database },
  { id: 2, title: "管理员", icon: UserRound },
  { id: 3, title: "AI（可选）", icon: Sparkles },
] as const;

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as ApiResponse<T>;
  if (!res.ok || json.code !== 0) {
    throw new Error(json.message || "请求失败");
  }
  return json.data;
}

export function SetupWizard() {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [error, setError] = useState<string | null>(null);

  const [db, setDb] = useState({
    host: "127.0.0.1",
    port: 5432,
    name: "mediahub",
    user: "mediahub",
    password: "",
    ssl: false,
  });
  const [probe, setProbe] = useState<Probe | null>(null);
  const [testing, setTesting] = useState(false);

  const [orgName, setOrgName] = useState("root");
  const [admin, setAdmin] = useState({
    username: "admin",
    displayName: "管理员",
    password: "",
    confirm: "",
  });

  const [ai, setAi] = useState({
    baseUrl: "",
    apiKey: "",
    model: "",
    embedModel: "",
    embedBaseUrl: "",
    embedApiKey: "",
    embeddingEnabled: true,
  });

  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<{ username: string } | null>(null);

  const extensionOk = useMemo(() => {
    if (!probe) return false;
    return (
      Boolean(probe.extensions.vector) &&
      Boolean(probe.extensions.pg_trgm) &&
      Boolean(probe.extensions.citext)
    );
  }, [probe]);

  const canLeaveDbStep = Boolean(
    probe &&
      (probe.ok || (probe.databaseExists === false && probe.canCreateDatabase)) &&
      !probe.hasExistingData &&
      (probe.ok ? extensionOk || probe.canCreateExtensions : true),
  );

  const passwordError = useMemo(() => {
    if (!admin.password) return null;
    if (admin.password.length < 10) return "密码至少 10 位";
    if (!/[a-zA-Z]/.test(admin.password) || !/[0-9]/.test(admin.password)) {
      return "密码需同时包含字母和数字";
    }
    return null;
  }, [admin.password]);

  const canSubmit = useMemo(() => {
    return (
      canLeaveDbStep &&
      orgName.trim().length > 0 &&
      admin.username.trim().length >= 3 &&
      admin.displayName.trim().length > 0 &&
      admin.password.length > 0 &&
      admin.password === admin.confirm &&
      !passwordError
    );
  }, [canLeaveDbStep, orgName, admin, passwordError]);

  async function testConnection() {
    setTesting(true);
    setError(null);
    setProbe(null);
    try {
      const data = await postJson<Probe>("/api/setup/test-db", { database: db });
      setProbe(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setTesting(false);
    }
  }

  async function submit() {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        database: db,
        org: { name: orgName.trim() },
        admin: {
          username: admin.username.trim(),
          displayName: admin.displayName.trim(),
          password: admin.password,
        },
        ai: ai.baseUrl.trim()
          ? {
              ...ai,
              baseUrl: ai.baseUrl.trim(),
              apiKey: ai.apiKey.trim(),
              model: ai.model.trim(),
              embedModel: ai.embedModel.trim(),
            }
          : undefined,
      };
      const result = await postJson<{ username: string; orgName: string }>(
        "/api/setup/init",
        payload,
      );
      setDone({ username: result.username });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-muted/30 px-4">
        <Card className="w-full max-w-lg">
          <CardHeader className="items-center text-center">
            <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <CardTitle>初始化完成</CardTitle>
            <CardDescription>
              管理员账号 <span className="font-mono">{done.username}</span> 已创建，
              现在可以登录了。
            </CardDescription>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            数据库结构已就绪，JWT 密钥已生成并写入
            <code className="mx-1 rounded bg-muted px-1">/data/config/config.json</code>
            （权限 600）。
          </CardContent>
          <CardFooter>
            <Button asChild className="w-full">
              <Link href="/login">前往登录</Link>
            </Button>
          </CardFooter>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-muted/30 px-4 py-10">
      <div className="mx-auto w-full max-w-3xl">
        <div className="mb-8 text-center">
          <div className="mb-2 inline-flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <Database className="h-4 w-4" />
            MediaHub 初始化
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">
            配置你的媒体库
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            三步完成：连接数据库、创建管理员、按需接入 AI
          </p>
        </div>

        <ol className="mb-6 flex items-center justify-center gap-2">
          {STEPS.map((s, index) => {
            const Icon = s.icon;
            const active = step === s.id;
            const complete = step > s.id;
            return (
              <li key={s.id} className="flex items-center gap-2">
                <div
                  className={cn(
                    "flex h-9 w-9 items-center justify-center rounded-full border text-sm",
                    active && "border-primary bg-primary text-primary-foreground",
                    complete && "border-emerald-500 bg-emerald-500 text-white",
                    !active && !complete && "bg-background text-muted-foreground",
                  )}
                >
                  {complete ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                </div>
                <span
                  className={cn(
                    "text-sm",
                    active ? "font-medium" : "text-muted-foreground",
                  )}
                >
                  {s.title}
                </span>
                {index < STEPS.length - 1 && (
                  <div className="mx-1 h-px w-8 bg-border" />
                )}
              </li>
            );
          })}
        </ol>

        <Card>
          {step === 1 && (
            <>
              <CardHeader>
                <CardTitle>连接 PostgreSQL</CardTitle>
                <CardDescription>
                  需要 PostgreSQL ≥14，并允许安装 vector / pg_trgm / citext 扩展。
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="db-host">主机</Label>
                    <Input
                      id="db-host"
                      value={db.host}
                      onChange={(e) => setDb({ ...db, host: e.target.value })}
                      placeholder="127.0.0.1 或 host.docker.internal"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="db-port">端口</Label>
                    <Input
                      id="db-port"
                      type="number"
                      value={db.port}
                      onChange={(e) =>
                        setDb({ ...db, port: Number(e.target.value) || 0 })
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="db-name">数据库名</Label>
                    <Input
                      id="db-name"
                      value={db.name}
                      onChange={(e) => setDb({ ...db, name: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="db-user">用户名</Label>
                    <Input
                      id="db-user"
                      value={db.user}
                      onChange={(e) => setDb({ ...db, user: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="db-password">密码</Label>
                    <Input
                      id="db-password"
                      type="password"
                      value={db.password}
                      onChange={(e) => setDb({ ...db, password: e.target.value })}
                      autoComplete="new-password"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={db.ssl}
                    onChange={(e) => setDb({ ...db, ssl: e.target.checked })}
                    className="h-4 w-4 rounded border-input"
                  />
                  启用 SSL（自签证书将跳过校验）
                </label>

                <div className="flex items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={testConnection}
                    disabled={testing}
                  >
                    {testing && <Loader2 className="h-4 w-4 animate-spin" />}
                    测试连接
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    测试只读探测，不会修改数据库
                  </span>
                </div>

                {probe && (
                  <Alert variant={canLeaveDbStep ? "success" : "warning"}>
                    <AlertTitle>
                      {probe.ok
                        ? `连接成功 · PostgreSQL ${probe.serverVersion ?? ""}`
                        : probe.databaseExists === false
                          ? "数据库不存在"
                          : "连接失败"}
                    </AlertTitle>
                    <AlertDescription className="space-y-2">
                      {probe.error && <p>{probe.error}</p>}
                      {probe.ok && (
                        <div className="flex flex-wrap gap-1.5">
                          {(["vector", "pg_trgm", "citext"] as const).map((ext) => (
                            <Badge
                              key={ext}
                              variant={probe.extensions[ext] ? "success" : "destructive"}
                            >
                              {ext}
                              {probe.extensions[ext] ? ` ${probe.extensions[ext]}` : " 缺失"}
                            </Badge>
                          ))}
                          <Badge variant={probe.canCreateExtensions ? "secondary" : "outline"}>
                            {probe.canCreateExtensions
                              ? "可自动创建扩展"
                              : "无扩展创建权限"}
                          </Badge>
                        </div>
                      )}
                      {probe.databaseExists === false && probe.canCreateDatabase && (
                        <p>提交初始化时将自动创建该数据库。</p>
                      )}
                      {probe.hasExistingData && (
                        <p className="font-medium text-destructive">
                          该库已有组织数据，无法重复初始化，请换一个空库。
                        </p>
                      )}
                    </AlertDescription>
                  </Alert>
                )}
              </CardContent>
            </>
          )}

          {step === 2 && (
            <>
              <CardHeader>
                <CardTitle>管理员与根组织</CardTitle>
                <CardDescription>
                  管理员拥有全部权限；根组织是组织树的起点。
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="org-name">根组织名称</Label>
                  <Input
                    id="org-name"
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    maxLength={64}
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="admin-username">管理员用户名</Label>
                    <Input
                      id="admin-username"
                      value={admin.username}
                      onChange={(e) => setAdmin({ ...admin, username: e.target.value })}
                      autoComplete="username"
                    />
                    <p className="text-xs text-muted-foreground">
                      登录时使用用户名 + 密码，不区分大小写
                    </p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="admin-display">显示名</Label>
                    <Input
                      id="admin-display"
                      value={admin.displayName}
                      onChange={(e) =>
                        setAdmin({ ...admin, displayName: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="admin-password">密码</Label>
                    <Input
                      id="admin-password"
                      type="password"
                      value={admin.password}
                      onChange={(e) => setAdmin({ ...admin, password: e.target.value })}
                      autoComplete="new-password"
                    />
                    <p className={cn("text-xs", passwordError ? "text-destructive" : "text-muted-foreground")}>
                      {passwordError ?? "至少 10 位，需包含字母和数字"}
                    </p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="admin-confirm">确认密码</Label>
                    <Input
                      id="admin-confirm"
                      type="password"
                      value={admin.confirm}
                      onChange={(e) => setAdmin({ ...admin, confirm: e.target.value })}
                      autoComplete="new-password"
                    />
                    {admin.confirm && admin.confirm !== admin.password && (
                      <p className="text-xs text-destructive">两次输入不一致</p>
                    )}
                  </div>
                </div>
              </CardContent>
            </>
          )}

          {step === 3 && (
            <>
              <CardHeader>
                <CardTitle>接入 AI（可跳过）</CardTitle>
                <CardDescription>
                  任意 OpenAI 兼容网关均可。跳过不影响上传，之后可在系统设置里补充。
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="ai-base">Base URL</Label>
                  <Input
                    id="ai-base"
                    placeholder="https://your-gateway/v1"
                    value={ai.baseUrl}
                    onChange={(e) => setAi({ ...ai, baseUrl: e.target.value })}
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="ai-key">API Key</Label>
                    <Input
                      id="ai-key"
                      type="password"
                      value={ai.apiKey}
                      onChange={(e) => setAi({ ...ai, apiKey: e.target.value })}
                      autoComplete="off"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="ai-model">分析任务模型</Label>
                    <Input
                      id="ai-model"
                      placeholder="多模态模型，负责图片/视频分析与摘要"
                      value={ai.model}
                      onChange={(e) => setAi({ ...ai, model: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="ai-embed">向量模型（可选）</Label>
                    <Input
                      id="ai-embed"
                      placeholder="仅用于语义检索的 embedding 模型"
                      value={ai.embedModel}
                      onChange={(e) => setAi({ ...ai, embedModel: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="ai-embed-base">向量服务 Base URL（可选）</Label>
                    <Input
                      id="ai-embed-base"
                      placeholder="留空复用分析服务"
                      value={ai.embedBaseUrl}
                      onChange={(e) => setAi({ ...ai, embedBaseUrl: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="ai-embed-key">向量服务 API Key（可选）</Label>
                    <Input
                      id="ai-embed-key"
                      type="password"
                      placeholder="留空复用分析 API Key"
                      value={ai.embedApiKey}
                      onChange={(e) => setAi({ ...ai, embedApiKey: e.target.value })}
                      autoComplete="off"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-6 text-sm">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-input"
                      checked={ai.embeddingEnabled}
                      onChange={(e) =>
                        setAi({ ...ai, embeddingEnabled: e.target.checked })
                      }
                    />
                    启用向量检索
                  </label>
                </div>
              </CardContent>
            </>
          )}

          {error && (
            <div className="px-6 pb-2">
              <Alert variant="destructive">
                <AlertTitle>操作失败</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            </div>
          )}

          <CardFooter className="flex items-center justify-between border-t pt-6">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setStep((s) => (s === 1 ? 1 : ((s - 1) as 1 | 2 | 3)))}
              disabled={step === 1 || submitting}
            >
              <ChevronLeft className="h-4 w-4" />
              上一步
            </Button>

            {step < 3 ? (
              <Button
                type="button"
                disabled={
                  step === 1
                    ? !canLeaveDbStep
                    : !orgName.trim() ||
                      admin.username.trim().length < 3 ||
                      !admin.displayName.trim() ||
                      !admin.password ||
                      admin.password !== admin.confirm ||
                      Boolean(passwordError)
                }
                onClick={() => setStep((s) => ((s + 1) as 1 | 2 | 3))}
              >
                下一步
                <ChevronRight className="h-4 w-4" />
              </Button>
            ) : (
              <Button type="button" onClick={submit} disabled={!canSubmit || submitting}>
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                完成初始化
                <Check className="h-4 w-4" />
              </Button>
            )}
          </CardFooter>
        </Card>

        <p className="mt-6 text-center text-xs text-muted-foreground">
          初始化只会执行一次；完成后所有访问将跳转到登录页。
        </p>
      </div>
    </div>
  );
}
