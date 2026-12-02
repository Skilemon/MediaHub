import { and, desc, eq, gte, ilike, inArray, isNotNull, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { embedText } from "@/lib/ai/client";
import { getConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import {
  assets,
  blobs,
  organizations,
  searchLogs,
  users,
} from "@/lib/db/schema";
import type { AuthContext } from "@/lib/auth/session";
import type { AssetListItem } from "@/lib/assets/service";
import { parseIntent } from "./intent";
import type { ParsedQuery } from "./types";

export type { ParsedQuery } from "./types";

const TIME_WORDS = [
  "今天",
  "昨天",
  "前天",
  "本周",
  "这周",
  "上周",
  "本月",
  "这个月",
  "上个月",
  "今年",
  "去年",
];

function startOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function parseTimeFilters(text: string): {
  from?: Date;
  to?: Date;
  stripped: string;
} {
  const now = new Date();
  let from: Date | undefined;
  let to: Date | undefined;
  let stripped = text;

  const take = (word: string, start: Date, end?: Date) => {
    if (!stripped.includes(word)) return;
    from = start;
    to = end;
    stripped = stripped.replaceAll(word, " ");
  };

  const today = startOfDay(now);
  take("今天", today);
  take("昨天", new Date(today.getTime() - 86_400_000), today);
  take("前天", new Date(today.getTime() - 2 * 86_400_000), new Date(today.getTime() - 86_400_000));

  const day = now.getDay() === 0 ? 7 : now.getDay();
  const monday = new Date(today.getTime() - (day - 1) * 86_400_000);
  take("本周", monday);
  take("这周", monday);
  take("上周", new Date(monday.getTime() - 7 * 86_400_000), monday);

  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  take("本月", monthStart);
  take("这个月", monthStart);
  take(
    "上个月",
    new Date(now.getFullYear(), now.getMonth() - 1, 1),
    monthStart,
  );

  const yearStart = new Date(now.getFullYear(), 0, 1);
  take("今年", yearStart);
  take("去年", new Date(now.getFullYear() - 1, 0, 1), yearStart);

  const recent = stripped.match(/最近\s*(\d+)\s*天|近\s*(\d+)\s*天/);
  if (recent) {
    const days = Number(recent[1] || recent[2]);
    from = new Date(today.getTime() - (days - 1) * 86_400_000);
    stripped = stripped.replace(recent[0], " ");
  }

  return { from, to, stripped };
}

export type OrgLite = { id: string; name: string; path: string };

const ORG_SUFFIXES = [
  "融媒体中心",
  "广播电视台",
  "电视台",
  "日报社",
  "传媒集团",
  "分公司",
  "工作室",
  "中心",
  "公司",
  "集团",
  "部门",
];

const GENERIC_ALIASES = new Set(["中心", "公司", "集团", "部门", "工作室"]);

export function detectOrgMention(
  raw: string,
  orgs: OrgLite[],
): { orgIds: string[]; orgNames: string[]; cleaned: string; alias: string | null } {
  const aliasMap = new Map<string, OrgLite[]>();
  for (const org of orgs) {
    const aliases = new Set<string>([org.name.trim()]);
    for (const suffix of ORG_SUFFIXES) {
      if (org.name.endsWith(suffix)) {
        const stripped = org.name.slice(0, -suffix.length).trim();
        if (stripped.length >= 2) aliases.add(stripped);
      }
    }
    for (const alias of aliases) {
      if (alias.length < 2 || GENERIC_ALIASES.has(alias)) continue;
      const key = alias.toLowerCase();
      const list = aliasMap.get(key) ?? [];
      list.push(org);
      aliasMap.set(key, list);
    }
  }

  const aliases = Array.from(aliasMap.keys()).sort((a, b) => b.length - a.length);
  const lower = raw.toLowerCase();
  for (const alias of aliases) {
    if (!lower.includes(alias)) continue;
    const orgsForAlias = aliasMap.get(alias)!;
    const cleaned = raw.replace(new RegExp(alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), " ");
    return {
      orgIds: Array.from(new Set(orgsForAlias.map((o) => o.id))),
      orgNames: Array.from(new Set(orgsForAlias.map((o) => o.name))),
      cleaned,
      alias,
    };
  }

  return { orgIds: [], orgNames: [], cleaned: raw, alias: null };
}

const STOPWORDS = new Set([
  "的",
  "了",
  "和",
  "与",
  "及",
  "一个",
  "那个",
  "这个",
  "一些",
  "拍摄",
  "拍的",
  "拍",
  "找",
  "搜索",
  "有关",
  "关于",
  "视频",
  "影片",
  "图片",
  "照片",
  "相片",
]);

export function parseQuery(raw: string): ParsedQuery {
  let text = raw.trim().replace(/的/g, " ");
  let kind: "image" | "video" | undefined;
  if (/视频|影片|片段|录像/.test(text)) {
    kind = "video";
    text = text.replace(/视频|影片|片段|录像/g, " ");
  } else if (/图片|照片|相片|图像/.test(text)) {
    kind = "image";
    text = text.replace(/图片|照片|相片|图像/g, " ");
  }

  const { from, to, stripped } = parseTimeFilters(text);

  const tokens = stripped
    .split(/[\s，,。、；;：:！!？?()（）\[\]【】]+/)
    .map((token) => token.trim())
    .filter((token) => token && !STOPWORDS.has(token) && token.length <= 30);

  let keywords = Array.from(new Set(tokens));
  if (keywords.length === 0) {
    const residual = stripped.replace(/[\s，,。、；;：:！!？?()（）]+/g, "").trim();
    if (residual && !STOPWORDS.has(residual)) keywords = [residual];
  }

  return {
    keywords: keywords.slice(0, 8),
    kind,
    from: from?.toISOString(),
    to: to?.toISOString(),
    parsedBy: "rule",
  };
}

function scopeConditions(ctx: AuthContext): SQL[] {
  const conditions: SQL[] = [isNull(assets.deletedAt)];
  if (!ctx.isAdmin) {
    const subquery = getDb()
      .select({ id: organizations.id })
      .from(organizations)
      .where(sql`${organizations.path} like ${`${ctx.org.path}%`}`);
    conditions.push(inArray(assets.orgId, subquery));
    conditions.push(
      or(eq(assets.visibility, "org"), eq(assets.uploaderId, ctx.user.id))!,
    );
  }
  return conditions;
}

function toListItem(
  asset: typeof assets.$inferSelect,
  blob: typeof blobs.$inferSelect,
  uploaderName: string,
): AssetListItem {
  return {
    id: asset.id,
    kind: asset.kind,
    originalName: asset.originalName,
    status: blob.status,
    progress: blob.status === "ready" ? 100 : 0,
    width: blob.width,
    height: blob.height,
    duration: blob.duration,
    size: blob.size,
    aiTitle: blob.aiTitle,
    aiTags: blob.aiTags ?? [],
    uploader: { id: asset.uploaderId, displayName: uploaderName },
    uploadedAt: asset.uploadedAt.toISOString(),
    capturedAt: asset.capturedAt?.toISOString() ?? null,
    thumbUrl: blob.thumbKey
      ? `/api/assets/${asset.id}/file?variant=thumb`
      : null,
    posterUrl: blob.posterKey
      ? `/api/assets/${asset.id}/file?variant=poster`
      : null,
  };
}

type Candidate = {
  asset: typeof assets.$inferSelect;
  blob: typeof blobs.$inferSelect;
  uploaderName: string;
  vectorScore: number;
  keywordScore: number;
};

function keywordScoreOf(
  blob: typeof blobs.$inferSelect,
  keywords: string[],
): number {
  if (keywords.length === 0) return 0;
  const haystack = [
    blob.aiTitle ?? "",
    blob.aiSummary ?? "",
    blob.searchText ?? "",
    (blob.aiTags ?? []).join(" "),
  ]
    .join(" ")
    .toLowerCase();
  const hits = keywords.filter((keyword) =>
    haystack.includes(keyword.toLowerCase()),
  ).length;
  return hits / keywords.length;
}

export async function searchAssets(
  ctx: AuthContext,
  input: {
    q: string;
    from?: string;
    to?: string;
    kind?: "image" | "video";
    uploaderId?: string;
    limit?: number;
  },
) {
  const cfg = getConfig();
  const started = Date.now();
  const db = getDb();

  const orgScope = ctx.isAdmin
    ? undefined
    : sql`${organizations.path} like ${`${ctx.org.path}%`}`;
  const visibleOrgs = await db
    .select({ id: organizations.id, name: organizations.name, path: organizations.path })
    .from(organizations)
    .where(orgScope);

  const mention = detectOrgMention(input.q, visibleOrgs);
  const parsed = await parseIntent(mention.cleaned, parseQuery);
  const kind = input.kind ?? parsed.kind;
  const from = input.from ?? parsed.from;
  const to = input.to ?? parsed.to;
  const limit = Math.min(100, Math.max(1, input.limit ?? 24));
  const keywords = parsed.keywords;

  const conditions = scopeConditions(ctx);
  if (kind) conditions.push(eq(assets.kind, kind));
  if (mention.orgIds.length > 0) {
    conditions.push(inArray(assets.orgId, mention.orgIds));
  }
  if (from) conditions.push(gte(assets.uploadedAt, new Date(from)));
  if (to) conditions.push(lte(assets.uploadedAt, new Date(to)));
  if (input.uploaderId) conditions.push(eq(assets.uploaderId, input.uploaderId));

  const baseWhere = and(...conditions);
  const candidates = new Map<string, Candidate>();

  // 向量检索用净化后的语义串：原始句子里的「上个月」「找一下」会稀释语义。
  const vectorText = parsed.semanticQuery ?? mention.cleaned;
  const vector =
    cfg.ai.embeddingEnabled && cfg.ai.embedModel
      ? await embedText(
          vectorText,
          undefined,
          Math.min(cfg.ai.timeoutMs, 8000),
        ).catch(() => null)
      : null;

  if (vector) {
    const vectorLiteral = `[${vector.join(",")}]`;
    const similarity = sql<number>`1 - (${blobs.embedding} <=> ${vectorLiteral}::vector)`;
    const rows = await db
      .select({
        asset: assets,
        blob: blobs,
        uploaderName: users.displayName,
        score: similarity,
      })
      .from(assets)
      .innerJoin(blobs, eq(assets.blobId, blobs.id))
      .innerJoin(users, eq(assets.uploaderId, users.id))
      .where(and(baseWhere, isNotNull(blobs.embedding)))
      .orderBy(desc(similarity))
      .limit(cfg.search.vectorTopK);

    for (const row of rows) {
      candidates.set(row.asset.id, {
        asset: row.asset,
        blob: row.blob,
        uploaderName: row.uploaderName,
        vectorScore: Number(row.score ?? 0),
        keywordScore: 0,
      });
    }
  }

  if (keywords.length > 0) {
    const keywordConditions = keywords.map((keyword) =>
      or(
        ilike(blobs.aiTitle, `%${keyword}%`),
        ilike(blobs.aiSummary, `%${keyword}%`),
        ilike(blobs.searchText, `%${keyword}%`),
        sql`array_to_string(${blobs.aiTags}, ' ') ilike ${`%${keyword}%`}`,
      ),
    );
    const rows = await db
      .select({
        asset: assets,
        blob: blobs,
        uploaderName: users.displayName,
      })
      .from(assets)
      .innerJoin(blobs, eq(assets.blobId, blobs.id))
      .innerJoin(users, eq(assets.uploaderId, users.id))
      .where(and(baseWhere, or(...keywordConditions)))
      .orderBy(desc(assets.uploadedAt))
      .limit(cfg.search.keywordTopK);

    for (const row of rows) {
      const existing = candidates.get(row.asset.id);
      if (existing) {
        existing.keywordScore = keywordScoreOf(row.blob, keywords);
      } else {
        candidates.set(row.asset.id, {
          asset: row.asset,
          blob: row.blob,
          uploaderName: row.uploaderName,
          vectorScore: 0,
          keywordScore: keywordScoreOf(row.blob, keywords),
        });
      }
    }
  }

  if (candidates.size === 0 && keywords.length === 0) {
    const rows = await db
      .select({
        asset: assets,
        blob: blobs,
        uploaderName: users.displayName,
      })
      .from(assets)
      .innerJoin(blobs, eq(assets.blobId, blobs.id))
      .innerJoin(users, eq(assets.uploaderId, users.id))
      .where(baseWhere)
      .orderBy(desc(assets.uploadedAt))
      .limit(limit);
    for (const row of rows) {
      candidates.set(row.asset.id, {
        asset: row.asset,
        blob: row.blob,
        uploaderName: row.uploaderName,
        vectorScore: 0,
        keywordScore: 0,
      });
    }
  }

  const weights = { ...cfg.search.weights };
  if (!vector) {
    const sum = weights.keyword + weights.freshness || 1;
    weights.keyword /= sum;
    weights.freshness /= sum;
    weights.vector = 0;
  }

  const now = Date.now();
  const candidateList = Array.from(candidates.values());
  const minVector = cfg.search.minVectorScore;
  const filtered = keywords.length
    ? candidateList.filter(
        (candidate) =>
          candidate.keywordScore > 0 || candidate.vectorScore >= minVector,
      )
    : candidateList;

  const items = filtered
    .map((candidate) => {
      const ageDays = Math.max(
        0,
        (now - candidate.asset.uploadedAt.getTime()) / 86_400_000,
      );
      const freshness = Math.max(0, 1 - ageDays / 365);
      const score =
        candidate.vectorScore * weights.vector +
        candidate.keywordScore * weights.keyword +
        freshness * weights.freshness;

      const haystack = [
        candidate.blob.aiTitle ?? "",
        candidate.blob.aiSummary ?? "",
        candidate.blob.searchText ?? "",
      ].join(" ");
      const matchedTags = (candidate.blob.aiTags ?? []).filter((tag) =>
        keywords.some((keyword) =>
          tag.toLowerCase().includes(keyword.toLowerCase()),
        ),
      );

      const lower = haystack.toLowerCase();
      const hit = keywords
        .map((keyword) => lower.indexOf(keyword.toLowerCase()))
        .filter((index) => index >= 0)
        .sort((a, b) => a - b)[0];
      const summary = candidate.blob.aiSummary ?? "";
      const snippet =
        hit !== undefined
          ? `…${haystack.slice(Math.max(0, hit - 40), hit + 120)}…`
          : summary.slice(0, 160) || candidate.blob.aiTitle || "";

      return {
        asset: toListItem(candidate.asset, candidate.blob, candidate.uploaderName),
        score: Number(score.toFixed(4)),
        snippet,
        matchedTags,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  void db
    .insert(searchLogs)
    .values({
      orgId: ctx.org.id,
      userId: ctx.user.id,
      query: input.q,
      filters: {
        kind,
        from,
        to,
        uploaderId: input.uploaderId ?? null,
        orgIds: mention.orgIds,
        parsedBy: parsed.parsedBy ?? "rule",
      },
      resultCount: items.length,
    })
    .catch(() => undefined);

  return {
    parsed: {
      keywords,
      kind: kind ?? null,
      from: from ?? null,
      to: to ?? null,
      uploaderId: input.uploaderId ?? null,
      orgIds: mention.orgIds,
      orgNames: mention.orgNames,
      parsedBy: parsed.parsedBy ?? "rule",
    },
    items,
    total: items.length,
    tookMs: Date.now() - started,
  };
}
