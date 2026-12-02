import { readFile } from "node:fs/promises";
import { z } from "zod";
import { AppError, ErrorCodes } from "@/lib/api/errors";
import { getConfig } from "@/lib/config";
import type { AiConfig } from "@/lib/config/schema";
import { formatTimecode, parseTimecode } from "@/lib/media/timecode";

export type MediaAnalysis = {
  title: string;
  summary: string;
  category: string;
  tags: string[];
  scene: string;
  objects: string[];
  ocrText: string;
  confidence: number;
  timeline: Array<{ time: string; event: string }>;
};

type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
};

export type Usage = { promptTokens: number; completionTokens: number; totalTokens: number };

class Semaphore {
  private active = 0;
  private queue: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  private acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.queue.push(() => {
        this.active += 1;
        resolve();
      });
    });
  }

  private release(): void {
    this.active -= 1;
    const next = this.queue.shift();
    if (next) next();
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }
}

const limiters = new Map<number, Semaphore>();
function limiter(concurrency: number): Semaphore {
  let instance = limiters.get(concurrency);
  if (!instance) {
    instance = new Semaphore(concurrency);
    limiters.set(concurrency, instance);
  }
  return instance;
}

export function isAiConfigured(cfg: AiConfig = getConfig().ai): boolean {
  return Boolean(cfg.baseUrl && cfg.model);
}

/**
 * 每个调用通道在网关侧其实是共享同一份配额的，但优先级不同：后台分析
 * 任务失败会堆积重试，搜索解析失败用户只是多等一次。所以搜索通道单独
 * 挂一个熔断器，网关持续报错时主动让路，避免把配额耗光后连累分析。
 */
type Breaker = { failures: number; openUntil: number };

const BREAKER_THRESHOLD = 5;
const BREAKER_COOLDOWN_MS = 60_000;
const breakers = new Map<string, Breaker>();

export function isAiCircuitOpen(scope: string): boolean {
  const breaker = breakers.get(scope);
  if (!breaker) return false;
  if (breaker.openUntil > Date.now()) return true;
  if (breaker.openUntil > 0) {
    breakers.delete(scope);
  }
  return false;
}

export function markAiSuccess(scope: string): void {
  breakers.delete(scope);
}

export function markAiFailure(scope: string): void {
  const breaker = breakers.get(scope) ?? { failures: 0, openUntil: 0 };
  breaker.failures += 1;
  if (breaker.failures >= BREAKER_THRESHOLD) {
    breaker.openUntil = Date.now() + BREAKER_COOLDOWN_MS;
    breaker.failures = 0;
    console.warn(
      `[ai] ${scope} 连续失败 ${BREAKER_THRESHOLD} 次，暂停 ${BREAKER_COOLDOWN_MS / 1000} 秒`,
    );
  }
  breakers.set(scope, breaker);
}

type RequestOverrides = { timeoutMs?: number; maxRetries?: number };

function endpoint(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${path}`;
}

async function requestJson(
  url: string,
  body: unknown,
  cfg: AiConfig,
  signal?: AbortSignal,
  overrides: RequestOverrides = {},
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;

  const timeoutMs = overrides.timeoutMs ?? cfg.timeoutMs;
  const maxRetries = overrides.maxRetries ?? cfg.maxRetries;

  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: combined,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
          lastError = new Error(`AI 网关返回 ${res.status}`);
          await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
          continue;
        }
        throw new AppError(
          ErrorCodes.AI_ERROR,
          `AI 网关返回 ${res.status}：${text.slice(0, 300)}`,
        );
      }
      return (await res.json()) as Record<string, unknown>;
    } catch (error) {
      if (error instanceof AppError) throw error;
      lastError = error as Error;
      if (attempt >= maxRetries) break;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
  throw new AppError(
    ErrorCodes.AI_ERROR,
    `AI 请求失败：${lastError?.message ?? "未知错误"}`,
  );
}

type ChatResponse = {
  choices?: Array<{
    finish_reason?: string;
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
      reasoning_content?: string;
    };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
};

/**
 * analysis 走全局并发池；search 不排队——搜索的排队时间会直接变成用户
 * 等待，交给超时、0 重试和熔断兜底即可。
 */
export type ChatPool = "analysis" | "search";

export type ChatOptions = {
  model: string;
  maxTokens?: number;
  signal?: AbortSignal;
  pool?: ChatPool;
  timeoutMs?: number;
  maxRetries?: number;
};

export async function chat(
  messages: ChatMessage[],
  options: ChatOptions,
): Promise<{ content: string; usage: Usage }> {
  const cfg = getConfig().ai;
  if (!cfg.baseUrl) {
    throw new AppError(ErrorCodes.AI_ERROR, "AI 服务未配置");
  }

  const run = () => completeChat(messages, options, cfg);
  return options.pool === "search"
    ? run()
    : limiter(cfg.concurrency).run(run);
}

async function completeChat(
  messages: ChatMessage[],
  options: ChatOptions,
  cfg: AiConfig,
): Promise<{ content: string; usage: Usage }> {
  let maxTokens = options.maxTokens ?? cfg.maxTokens;
  // 搜索路径只尝试一次：输出被截断就重试会把延迟翻倍，不如直接回落。
  const maxAttempts = options.pool === "search" ? 1 : 3;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const body: Record<string, unknown> = {
      model: options.model,
      messages,
      temperature: 0.2,
      max_tokens: maxTokens,
      response_format: { type: "json_object" },
      // Keep thinking on but at the lowest effort tier. Omit `thinking` so
      // the mode follows `reasoning_effort` (per the API reference); `low`
      // enables thinking at minimum strength. Sending both risks the
      // `thinking` object overriding `reasoning_effort` back to default high.
      reasoning_effort: "low",
    };

    const json = (await requestJson(
      endpoint(cfg.baseUrl, "/chat/completions"),
      body,
      cfg,
      options.signal,
      { timeoutMs: options.timeoutMs, maxRetries: options.maxRetries },
    )) as ChatResponse;

    const content = json.choices?.[0]?.message?.content;
    const text =
      typeof content === "string"
        ? content
        : Array.isArray(content)
          ? content.map((part) => part.text ?? "").join("")
          : "";

    if (text) {
      return {
        content: text,
        usage: {
          promptTokens: json.usage?.prompt_tokens ?? 0,
          completionTokens: json.usage?.completion_tokens ?? 0,
          totalTokens: json.usage?.total_tokens ?? 0,
        },
      };
    }

    const finish = json.choices?.[0]?.finish_reason;
    const reasoning = json.choices?.[0]?.message?.reasoning_content ?? "";
    if (finish === "length" && attempt < maxAttempts - 1 && maxTokens < 16384) {
      maxTokens = Math.min(16384, maxTokens * 2);
      continue;
    }
    throw new AppError(
      ErrorCodes.AI_ERROR,
      reasoning
        ? `AI 返回内容为空（推理占满输出预算，finish=${finish ?? "unknown"}），请提高 maxTokens`
        : `AI 返回内容为空（finish=${finish ?? "unknown"}）`,
    );
  }

  throw new AppError(ErrorCodes.AI_ERROR, "AI 返回内容为空");
}

const rawSchema = z
  .object({
    title: z.string().optional(),
    summary: z.string().optional(),
    category: z.string().optional(),
    tags: z.array(z.string()).optional(),
    scene: z.string().optional(),
    objects: z.array(z.string()).optional(),
    ocr_text: z.string().optional(),
    confidence: z.number().optional(),
    timeline: z
      .array(z.object({ time: z.union([z.string(), z.number()]), event: z.string() }))
      .optional(),
  })
  .passthrough();

export function extractJson(text: string): unknown | null {
  const trimmed = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function uniqStrings(values: string[], limit: number): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= limit) break;
  }
  return result;
}

const TIMELINE_MAX = 24;

/**
 * 规整关键时间点：解析成秒、按时间升序、去掉重复报点，再格式化成统一的
 * `m:ss`。模型偶尔会把 prompt 里的 `"mm:ss"` 模板原样吐回来，或写成
 * `1:5`、`65`、`1分30秒`；前端是按数组顺序直接渲染的，不排序就会出现
 * 时间点倒挂。解析不出秒数的一律丢弃，宁可少几点也不留无法定位的脏数据。
 */
function normalizeTimeline(
  entries: Array<{ time: string | number; event: string }>,
): Array<{ time: string; event: string }> {
  const parsed: Array<{ seconds: number; event: string }> = [];
  for (const entry of entries) {
    const event = entry.event.trim();
    if (!event) continue;
    const seconds = parseTimecode(entry.time);
    if (seconds === null) continue;
    parsed.push({ seconds, event });
  }

  parsed.sort((a, b) => a.seconds - b.seconds);

  const seen = new Set<number>();
  const timeline: Array<{ time: string; event: string }> = [];
  for (const item of parsed) {
    const key = Math.round(item.seconds);
    if (seen.has(key)) continue;
    seen.add(key);
    timeline.push({ time: formatTimecode(item.seconds), event: item.event });
    if (timeline.length >= TIMELINE_MAX) break;
  }
  return timeline;
}

export function normalizeAnalysis(raw: unknown): MediaAnalysis {
  const parsed = rawSchema.safeParse(raw);
  const item = parsed.success ? parsed.data : {};
  const timeline = normalizeTimeline(item.timeline ?? []);

  return {
    title: (item.title ?? "").trim().slice(0, 80) || "未识别内容",
    summary: (item.summary ?? "").trim().slice(0, 2000),
    category: (item.category ?? "").trim().slice(0, 32) || "其他",
    tags: uniqStrings(item.tags ?? [], 8),
    scene: (item.scene ?? "").trim().slice(0, 500),
    objects: uniqStrings(item.objects ?? [], 12),
    ocrText: (item.ocr_text ?? "").trim().slice(0, 1000),
    confidence: Math.min(1, Math.max(0, item.confidence ?? 0.6)),
    timeline,
  };
}

function analysisPrompt(context: string): string {
  return [
    "你是数字媒体内容分析助手。请只输出 JSON，不要输出 Markdown、解释或多余文字。",
    context,
    "JSON 结构：",
    '{"title":"不超过30字的标题","summary":"80-200字中文简介","category":"单一级分类：风景/人物/美食/建筑/动物/活动/文档/屏幕/其他","tags":["3-8个中文关键词"],"scene":"场景描述","objects":["主要物体或人物"],"ocr_text":"画面中的可读文字，没有则为空字符串","confidence":0.0}',
    "要求：tags 用中文短词；不要编造画面中不存在的内容；如果有文字，尽量转写。",
  ].join("\n");
}

export async function analyzeFrame(options: {
  filePath: string;
  context: string;
  signal?: AbortSignal;
}): Promise<{ analysis: MediaAnalysis; usage: Usage }> {
  const cfg = getConfig().ai;
  if (!isAiConfigured(cfg)) {
    throw new AppError(ErrorCodes.AI_ERROR, "AI 服务未配置，请先在系统设置中填写");
  }

  const buffer = await readFile(options.filePath);
  const dataUrl = `data:image/jpeg;base64,${buffer.toString("base64")}`;
  const { content, usage } = await chat(
    [
      {
        role: "user",
        content: [
          { type: "text", text: analysisPrompt(options.context) },
          { type: "image_url", image_url: { url: dataUrl } },
        ],
      },
    ],
    {
      model: cfg.model,
      maxTokens: Math.max(cfg.maxTokens, 2000),
      signal: options.signal,
    },
  );

  const parsed = extractJson(content);
  return { analysis: normalizeAnalysis(parsed), usage };
}

/**
 * 送进合并 prompt 的帧分析文本预算（字符）。
 *
 * 按本地模型 64k 上下文反推：65536 − 输出 maxTokens(8096) − prompt 模板(约 500)
 * − 10% 安全边际(约 6500)，可用输入约 50k token。中文 tokenizer 效率差异较大
 * （1 字符约合 0.7–1.5 token），取 36000 字符可在最悲观的 1.5 token/字符 假设下
 * 仍留出余量。再多只是拉长 ocr，收益很小却吃掉安全边际。
 */
export const FRAME_PROMPT_BUDGET = 36_000;
const MIN_SUMMARY_CHARS = 60;
const MIN_OCR_CHARS = 24;
/** 按超出比例回缩限额的最大轮次，压不动就交给抽稀兜底。 */
const MAX_SHRINK_ROUNDS = 4;

type CompactFrame = {
  t: number;
  title: string;
  summary: string;
  tags: string[];
  objects: string[];
  ocr: string;
};

function sampleEvenly<T>(items: T[], keep: number): T[] {
  if (keep >= items.length) return items;
  if (keep <= 1) return items.slice(0, 1);
  const result: T[] = [];
  let lastIndex = -1;
  for (let i = 0; i < keep; i += 1) {
    const index = Math.round((i * (items.length - 1)) / (keep - 1));
    if (index === lastIndex) continue;
    result.push(items[index]);
    lastIndex = index;
  }
  return result;
}

/**
 * 把逐帧分析压进 prompt 预算。
 *
 * 旧实现是 `JSON.stringify(compact).slice(0, 24000)` —— 对已序列化的 JSON 做
 * 字节盲切，同时造成两个后果：数组尾部（也就是时间靠后的画面）整条消失，
 * 且截断点落在字符串中间使 JSON 残缺。这里改成按帧分配字符预算：帧一条不
 * 丢，只压每帧的 summary/ocr 长度，因此时间覆盖始终完整，产出永远是合法 JSON。
 *
 * 三档策略：
 *   1. 按帧均分预算，首次分配即可装下 → 直接用。
 *   2. 装不下（内容里的引号、换行转义后膨胀，实际长度超过按字符估的预算）
 *      → 按超出比例回缩 summary/ocr 限额重试，仍保持全部帧。
 *   3. 回缩到下限还装不下（帧数极多）→ 才在数组层面均匀抽稀，首尾必留。
 *      抽稀发生在数组层面，不会切出半个对象。
 */
export function compactFramesForPrompt(
  frames: Array<{ time: number; analysis: MediaAnalysis }>,
  budget: number = FRAME_PROMPT_BUDGET,
): string {
  if (frames.length === 0) return "[]";

  const base: CompactFrame[] = frames.map((frame) => ({
    t: Math.round(frame.time),
    title: frame.analysis.title,
    summary: frame.analysis.summary,
    tags: frame.analysis.tags,
    objects: frame.analysis.objects,
    ocr: frame.analysis.ocrText,
  }));

  // 先量出不可压缩的部分（时间点、标题、标签、物体与 JSON 结构符号），
  // 剩下的额度才在 summary 与 ocr 之间按帧均分。
  const skeletonChars = JSON.stringify(
    base.map((frame) => ({ ...frame, summary: "", ocr: "" })),
  ).length;
  const perFrame = Math.floor(Math.max(0, budget - skeletonChars) / base.length);

  let summaryLimit = Math.min(300, Math.max(MIN_SUMMARY_CHARS, Math.floor(perFrame * 0.7)));
  let ocrLimit = Math.min(200, Math.max(MIN_OCR_CHARS, Math.floor(perFrame * 0.3)));
  const build = (summaryChars: number, ocrChars: number) =>
    base.map((frame) => ({
      ...frame,
      summary: frame.summary.slice(0, summaryChars),
      ocr: frame.ocr.slice(0, ocrChars),
    }));

  let compact = build(summaryLimit, ocrLimit);
  let text = JSON.stringify(compact);
  if (text.length <= budget) return text;

  // 第二档：按实际超出比例回缩限额。中文的引号、换行会转义成 \" 和 \n，
  // 使真实长度超过按原字符数估的预算；直接抽稀会白丢一批帧。
  for (let round = 0; round < MAX_SHRINK_ROUNDS; round += 1) {
    const ratio = budget / text.length;
    const nextSummary = Math.max(MIN_SUMMARY_CHARS, Math.floor(summaryLimit * ratio));
    const nextOcr = Math.max(MIN_OCR_CHARS, Math.floor(ocrLimit * ratio));
    // 双双压到下限仍无变化，说明余额都花在不可压缩的骨架上了。
    if (nextSummary >= summaryLimit && nextOcr >= ocrLimit) break;
    summaryLimit = nextSummary;
    ocrLimit = nextOcr;
    compact = build(summaryLimit, ocrLimit);
    text = JSON.stringify(compact);
    if (text.length <= budget) return text;
  }

  // 第三档：兜底抽稀。
  let keep = Math.max(2, Math.floor((compact.length * budget) / text.length));
  while (keep >= 2 && keep < compact.length) {
    compact = sampleEvenly(compact, keep);
    text = JSON.stringify(compact);
    if (text.length <= budget) return text;
    keep = Math.max(2, Math.floor((keep * budget) / text.length));
  }
  return text;
}

export async function mergeVideoAnalyses(options: {
  frames: Array<{ time: number; analysis: MediaAnalysis }>;
  duration: number;
  signal?: AbortSignal;
}): Promise<{ analysis: MediaAnalysis; usage: Usage }> {
  const cfg = getConfig().ai;

  const prompt = [
    "下面是一段视频按时间顺序抽取的若干帧的分析结果（JSON）。请综合这些信息，输出整段视频的最终分析。",
    "只输出 JSON，不要 Markdown。",
    `视频总时长：${Math.round(options.duration)} 秒。`,
    "输出结构：",
    '{"title":"不超过30字的标题","summary":"120-300字中文简介，概括主要内容与关键情节","category":"单一级分类：风景/人物/美食/建筑/动物/活动/文档/屏幕/其他","tags":["3-8个中文关键词"],"scene":"场景描述","objects":["主要物体或人物"],"ocr_text":"画面中重复出现或关键的文字","confidence":0.0,"timeline":[{"time":"m:ss","event":"关键事件"}]}',
    "timeline 请给出 3-8 个关键时间点，按时间升序排列，time 用 m:ss 格式（超过 1 小时用 h:mm:ss）。",
    "帧分析的时间覆盖了整段视频，请按实际时间分布给出时间点，不要集中在开头。若画面信息不足以判断，不要编造。",
    "帧分析：",
    compactFramesForPrompt(options.frames),
  ].join("\n");

  const { content, usage } = await chat(
    [{ role: "user", content: prompt }],
    {
      model: cfg.model,
      signal: options.signal,
      maxTokens: Math.max(cfg.maxTokens, 2500),
    },
  );

  return { analysis: normalizeAnalysis(extractJson(content)), usage };
}

export async function embedText(
  text: string,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<number[] | null> {
  const cfg = getConfig().ai;
  const embedBaseUrl = cfg.embedBaseUrl || cfg.baseUrl;
  if (!cfg.embeddingEnabled || !cfg.embedModel || !embedBaseUrl) return null;

  try {
    const embedCfg = {
      ...cfg,
      baseUrl: embedBaseUrl,
      apiKey: cfg.embedApiKey || cfg.apiKey,
    };
    const embedBody: Record<string, unknown> = {
      model: cfg.embedModel,
      input: text.slice(0, 8000),
      dimensions: cfg.embedDim,
    };
    // 向量调用不走并发池（不限流），但必须有硬超时，否则搜索会挂在
    // 一个卡住的 embedding 请求上。搜索场景不重试：网关不通时重试只是
    // 把 30ms 的失败拖成两秒的等待。
    const overrides: RequestOverrides = { timeoutMs, maxRetries: 0 };
    let json: { data?: Array<{ embedding?: number[] }> };
    try {
      json = (await requestJson(
        endpoint(embedBaseUrl, "/embeddings"),
        embedBody,
        embedCfg,
        signal,
        overrides,
      )) as { data?: Array<{ embedding?: number[] }> };
    } catch (error) {
      // 只有参数层面的失败才可能是服务不认 dimensions，去掉再试一次；
      // 网络、认证、限流类错误直接放弃，避免多等一轮。
      const message = error instanceof AppError ? error.message : "";
      if (!/返回 400|返回 422/.test(message)) throw error;
      delete embedBody.dimensions;
      json = (await requestJson(
        endpoint(embedBaseUrl, "/embeddings"),
        embedBody,
        embedCfg,
        signal,
        overrides,
      )) as { data?: Array<{ embedding?: number[] }> };
    }
    const vector = json.data?.[0]?.embedding;
    if (!Array.isArray(vector) || vector.length !== cfg.embedDim) {
      console.warn(
        `[ai] embedding 维度不匹配：期望 ${cfg.embedDim}，实际 ${vector?.length ?? 0}`,
      );
      return null;
    }
    return vector;
  } catch (error) {
    console.warn("[ai] embedding failed", error);
    return null;
  }
}

/** 向量通道自己的熔断 scope，与 LLM 解析的 "search" 互不影响。 */
export const EMBED_SCOPE = "embed";

/**
 * 搜索路径专用的向量调用。
 *
 * `embedText` 把请求异常和维度不匹配都吞成 `null`，调用方分不清「没开向量」
 * 和「向量服务挂了」；而它又被分析链路直接使用（写入 blob.embedding），
 * 不能改成抛错，也不能在内部熔断——否则一次抖动会让之后一分钟内完成的资产
 * 全部缺向量。
 *
 * 所以熔断只加在搜索这条路上：`/embeddings` 持续失败时停掉向量召回，
 * 关键词检索照常，而 LLM 解析不受牵连。
 */
export async function embedTextForSearch(
  text: string,
  timeoutMs?: number,
): Promise<number[] | null> {
  const cfg = getConfig().ai;
  if (!cfg.embeddingEnabled || !cfg.embedModel) return null;
  if (!(cfg.embedBaseUrl || cfg.baseUrl)) return null;
  if (isAiCircuitOpen(EMBED_SCOPE)) return null;

  const vector = await embedText(text, undefined, timeoutMs);
  if (vector) {
    markAiSuccess(EMBED_SCOPE);
  } else {
    markAiFailure(EMBED_SCOPE);
  }
  return vector;
}

export function buildSearchText(analysis: MediaAnalysis): string {
  return [
    analysis.title,
    analysis.summary,
    analysis.category,
    analysis.tags.join(" "),
    analysis.scene,
    analysis.objects.join(" "),
    analysis.ocrText,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 8000);
}
