import { z } from "zod";
import {
  chat,
  extractJson,
  isAiCircuitOpen,
  isAiConfigured,
  markAiFailure,
  markAiSuccess,
} from "@/lib/ai/client";
import { getConfig } from "@/lib/config";
import type { ParsedQuery } from "./types";

/**
 * 搜索解析走独立通道：不排并发池、只尝试一次、3 秒硬超时，失败即刻回落
 * 规则解析。目标是把「这句话到底想找什么」交给模型，但不能让模型成为
 * 搜索链路上的单点故障。
 */

const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX = 200;
const SCOPE = "search-intent";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type CacheEntry = { value: ParsedQuery; expiresAt: number };
const cache = new Map<string, CacheEntry>();

function cacheGet(key: string): ParsedQuery | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  // Map 保留插入顺序，重新插入即把条目挪到末尾，顺带实现 LRU。
  cache.delete(key);
  cache.set(key, hit);
  return hit.value;
}

function cacheSet(key: string, value: ParsedQuery): void {
  cache.delete(key);
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** 仅测试用：清空解析缓存，避免用例之间互相污染。 */
export function clearIntentCache(): void {
  cache.clear();
}

function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function buildPrompt(text: string, today: string): string {
  return [
    "你是媒体库检索条件解析器。把用户的一句话拆成结构化检索条件，只输出 JSON。",
    `今天是 ${today}。`,
    '输出结构：{"keywords":["内容关键词"],"kind":"image|video|null","from":"YYYY-MM-DD|null","to":"YYYY-MM-DD|null","semantic_query":"一句内容描述"}',
    "字段说明：",
    "- keywords：句子里表示内容的关键词，1-6 个中文短词；去掉时间词、类型词和口语虚词（找、那个、拍的、一下、一些）。",
    "- kind：只有用户明确指向图片（图片/照片/相片/截图/海报）时才填 image，明确指向视频（视频/录像/片段/影片）时才填 video；两种都提到、或都没提到，一律填 null。注意「短视频」「视频会议」「视频号」里的「视频」属于内容而不是类型，这种情况填 null，并把整词保留在 keywords 里。",
    "- from / to：日期范围，用户提到时间才填，否则都为 null。需要识别今天、昨天、前天、本周、上周、本月、上个月、最近一周、最近三天、今年、去年以及具体年月，并换算成实际日期；只有起点就只填 from，只有终点就只填 to。",
    "- semantic_query：一句不超过 30 字的内容描述，用于向量检索；不要包含时间、类型、数量信息。",
    "不要编造用户没有提到的条件。只输出 JSON，不要 Markdown，不要解释。",
    `用户输入：${text}`,
  ].join("\n");
}

const intentSchema = z.object({
  keywords: z.array(z.string()).optional(),
  kind: z.string().nullish(),
  from: z.string().nullish(),
  to: z.string().nullish(),
  semantic_query: z.string().nullish(),
});

function normalizeKind(raw: unknown): "image" | "video" | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim().toLowerCase();
  if (["image", "photo", "图片", "照片", "相片", "截图"].includes(value)) {
    return "image";
  }
  if (["video", "视频", "录像", "影片", "片段"].includes(value)) {
    return "video";
  }
  return undefined;
}

/** 起始日取当天零点。 */
function toStartOfDay(raw: string | null | undefined): string | undefined {
  const text = raw?.trim();
  if (!text || !DATE_RE.test(text)) return undefined;
  const date = new Date(`${text}T00:00:00`);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** 结束日取当天 23:59:59.999，避免把当天的资产漏掉。 */
function toEndOfDay(raw: string | null | undefined): string | undefined {
  const text = raw?.trim();
  if (!text || !DATE_RE.test(text)) return undefined;
  const date = new Date(`${text}T00:00:00`);
  if (Number.isNaN(date.getTime())) return undefined;
  date.setDate(date.getDate() + 1);
  date.setMilliseconds(date.getMilliseconds() - 1);
  return date.toISOString();
}

function uniq(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

function normalizeIntent(raw: z.infer<typeof intentSchema>): ParsedQuery {
  const keywords = uniq(
    (raw.keywords ?? [])
      .map((keyword) => keyword.trim())
      .filter((keyword) => keyword.length > 0 && keyword.length <= 30),
  ).slice(0, 8);
  const semantic = (raw.semantic_query ?? "").trim().slice(0, 200);

  return {
    keywords,
    kind: normalizeKind(raw.kind),
    from: toStartOfDay(raw.from),
    to: toEndOfDay(raw.to),
    semanticQuery: semantic || undefined,
    parsedBy: "ai",
  };
}

export async function parseIntent(
  text: string,
  fallback: (input: string) => ParsedQuery,
): Promise<ParsedQuery> {
  const key = text.trim();
  if (!key) return { ...fallback(key), parsedBy: "rule" };

  const cached = cacheGet(key);
  if (cached) return cached;

  const cfg = getConfig().ai;
  if (!isAiConfigured(cfg) || isAiCircuitOpen(SCOPE)) {
    return { ...fallback(key), parsedBy: "rule" };
  }

  try {
    const { content } = await chat(
      [{ role: "user", content: buildPrompt(key, todayIso()) }],
      {
        model: cfg.model,
        maxTokens: 800,
        pool: "search",
        timeoutMs: cfg.searchTimeoutMs,
        maxRetries: 0,
      },
    );

    const parsed = intentSchema.safeParse(extractJson(content));
    if (!parsed.success) throw new Error("AI 返回结构无法解析");

    const value = normalizeIntent(parsed.data);
    if (
      value.keywords.length === 0 &&
      !value.kind &&
      !value.from &&
      !value.to
    ) {
      throw new Error("AI 未提取到有效条件");
    }

    markAiSuccess(SCOPE);
    cacheSet(key, value);
    return value;
  } catch (error) {
    markAiFailure(SCOPE);
    console.warn(
      "[search] AI 解析失败，回落规则解析:",
      (error as Error).message,
    );
    return { ...fallback(key), parsedBy: "rule" };
  }
}
