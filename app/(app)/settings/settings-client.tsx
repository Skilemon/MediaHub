"use client";

import { apiFetch } from "@/lib/client/api";

import { useEffect, useState } from "react";
import { Loader2, Save } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Settings = {
  database: { host: string; port: number; name: string; user: string; password: string };
  app: { name: string; baseUrl: string; timezone: string; logLevel: string };
  ai: {
    baseUrl: string;
    apiKey: string;
    model: string;
    embedModel: string;
    embedBaseUrl: string;
    embedApiKey: string;
    embeddingEnabled: boolean;
    timeoutMs: number;
    maxRetries: number;
    concurrency: number;
    maxTokens: number;
    searchRateLimit: number;
    searchTimeoutMs: number;
  };
  upload: {
    chunkSize: number;
    maxImageSize: number;
    maxVideoSize: number;
    freeSpaceFactor: number;
    clientConcurrency: number;
  };
  transcode: {
    enabled: boolean;
    targetHeight: number;
    crf: number;
    preset: string;
    audioBitrate: string;
    keepPlaybackProxy: boolean;
  };
};

export function SettingsClient() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [siteTitle, setSiteTitle] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const [ai, setAi] = useState<Settings["ai"] | null>(null);
  const [upload, setUpload] = useState({
    maxImageMB: 100,
    maxVideoGB: 10,
    chunkMB: 16,
    clientConcurrency: 3,
  });
  const [transcode, setTranscode] = useState<Settings["transcode"] | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await apiFetch("/api/settings");
        const json = await res.json();
        if (!res.ok || json.code !== 0) throw new Error(json.message);
        const data = json.data as Settings;
        setSettings(data);
        setSiteTitle(data.app.name);
        setAi(data.ai);
        setTranscode(data.transcode);
        setUpload({
          maxImageMB: Math.round(data.upload.maxImageSize / 1024 ** 2),
          maxVideoGB: Math.round((data.upload.maxVideoSize / 1024 ** 3) * 10) / 10,
          chunkMB: Math.round(data.upload.chunkSize / 1024 ** 2),
          clientConcurrency: data.upload.clientConcurrency,
        });
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function save() {
    if (!ai || !transcode || !siteTitle.trim()) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const res = await apiFetch("/api/settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          app: { name: siteTitle.trim() },
          ai,
          transcode,
          upload: {
            maxImageSize: upload.maxImageMB * 1024 ** 2,
            maxVideoSize: Math.round(upload.maxVideoGB * 1024 ** 3),
            chunkSize: upload.chunkMB * 1024 ** 2,
            clientConcurrency: upload.clientConcurrency,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || json.code !== 0) throw new Error(json.message);
      document.title = siteTitle.trim();
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (loading || !ai || !transcode || !settings) {
    return (
      <div className="flex h-60 items-center justify-center text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        加载中…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">系统设置</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          修改后立即写入配置文件并热加载；密钥字段留空表示保持不变。
        </p>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {saved && (
        <Alert variant="success">
          <AlertDescription>设置已保存并生效。</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">站点信息</CardTitle>
          <CardDescription>显示在浏览器标签页和页面标题中</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            <Label htmlFor="site-title">网页标题</Label>
            <Input
              id="site-title"
              value={siteTitle}
              maxLength={64}
              onChange={(e) => setSiteTitle(e.target.value)}
              placeholder="例如：A市融媒体中心媒体库"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">AI 服务</CardTitle>
          <CardDescription>OpenAI 兼容接口，支持自定义网关与模型名</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="ai-base">Base URL</Label>
            <Input
              id="ai-base"
              value={ai.baseUrl}
              onChange={(e) => setAi({ ...ai, baseUrl: e.target.value })}
              placeholder="https://your-gateway/v1"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-key">API Key</Label>
            <Input
              id="ai-key"
              type="password"
              value={ai.apiKey}
              onChange={(e) => setAi({ ...ai, apiKey: e.target.value })}
              placeholder="留空或保持 ****** 表示不修改"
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
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="ai-concurrency">并发</Label>
              <Input
                id="ai-concurrency"
                type="number"
                min={1}
                max={32}
                value={ai.concurrency}
                onChange={(e) =>
                  setAi({ ...ai, concurrency: Number(e.target.value) || 1 })
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ai-timeout">超时（毫秒）</Label>
              <Input
                id="ai-timeout"
                type="number"
                value={ai.timeoutMs}
                onChange={(e) =>
                  setAi({ ...ai, timeoutMs: Number(e.target.value) || 120000 })
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ai-retries">重试次数</Label>
              <Input
                id="ai-retries"
                type="number"
                min={0}
                max={10}
                value={ai.maxRetries}
                onChange={(e) =>
                  setAi({ ...ai, maxRetries: Number(e.target.value) || 0 })
                }
              />
            </div>
          </div>

          <div className="space-y-3 rounded-lg border p-4">
            <div>
              <div className="text-sm font-medium">向量服务</div>
              <p className="mt-1 text-xs text-muted-foreground">
                与分析服务相互独立；Base URL / API Key 留空时复用上方配置。
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="ai-embed">向量模型</Label>
                <Input
                  id="ai-embed"
                  placeholder="仅用于语义检索的 embedding 模型"
                  value={ai.embedModel}
                  onChange={(e) => setAi({ ...ai, embedModel: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="ai-embed-base">向量服务 Base URL</Label>
                <Input
                  id="ai-embed-base"
                  placeholder="留空复用分析服务 Base URL"
                  value={ai.embedBaseUrl}
                  onChange={(e) => setAi({ ...ai, embedBaseUrl: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="ai-embed-key">向量服务 API Key</Label>
              <Input
                id="ai-embed-key"
                type="password"
                placeholder="留空复用分析 API Key；****** 表示不修改"
                value={ai.embedApiKey}
                onChange={(e) => setAi({ ...ai, embedApiKey: e.target.value })}
                autoComplete="off"
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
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
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">上传限制</CardTitle>
          <CardDescription>保存后对新上传生效</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="max-image">图片上限（MB）</Label>
            <Input
              id="max-image"
              type="number"
              value={upload.maxImageMB}
              onChange={(e) =>
                setUpload({ ...upload, maxImageMB: Number(e.target.value) || 1 })
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="max-video">视频上限（GB）</Label>
            <Input
              id="max-video"
              type="number"
              step="0.5"
              value={upload.maxVideoGB}
              onChange={(e) =>
                setUpload({ ...upload, maxVideoGB: Number(e.target.value) || 1 })
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="chunk">分片大小（MB）</Label>
            <Input
              id="chunk"
              type="number"
              value={upload.chunkMB}
              onChange={(e) =>
                setUpload({ ...upload, chunkMB: Number(e.target.value) || 1 })
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="client-concurrency">客户端并发</Label>
            <Input
              id="client-concurrency"
              type="number"
              min={1}
              max={10}
              value={upload.clientConcurrency}
              onChange={(e) =>
                setUpload({
                  ...upload,
                  clientConcurrency: Number(e.target.value) || 1,
                })
              }
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">视频转码</CardTitle>
          <CardDescription>播放代理参数，修改后对新任务生效</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-input"
              checked={transcode.enabled}
              onChange={(e) =>
                setTranscode({ ...transcode, enabled: e.target.checked })
              }
            />
            启用强制转码
          </label>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="tc-height">目标高度</Label>
              <Input
                id="tc-height"
                type="number"
                value={transcode.targetHeight}
                onChange={(e) =>
                  setTranscode({
                    ...transcode,
                    targetHeight: Number(e.target.value) || 720,
                  })
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tc-crf">CRF</Label>
              <Input
                id="tc-crf"
                type="number"
                min={0}
                max={51}
                value={transcode.crf}
                onChange={(e) =>
                  setTranscode({ ...transcode, crf: Number(e.target.value) || 26 })
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tc-preset">Preset</Label>
              <select
                id="tc-preset"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={transcode.preset}
                onChange={(e) =>
                  setTranscode({ ...transcode, preset: e.target.value })
                }
              >
                {["ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow"].map(
                  (preset) => (
                    <option key={preset} value={preset}>
                      {preset}
                    </option>
                  ),
                )}
              </select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-input"
              checked={transcode.keepPlaybackProxy}
              onChange={(e) =>
                setTranscode({ ...transcode, keepPlaybackProxy: e.target.checked })
              }
            />
            分析完成后保留播放代理
          </label>
        </CardContent>
      </Card>

      <div className="flex justify-end pb-8">
        <Button onClick={save} disabled={saving || !siteTitle.trim()}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          保存设置
        </Button>
      </div>
    </div>
  );
}
