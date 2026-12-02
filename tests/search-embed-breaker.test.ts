import { beforeEach, describe, expect, it, vi } from "vitest";

const state = { embeddingEnabled: true };

vi.mock("@/lib/config", () => ({
  getConfig: () => ({
    ai: {
      baseUrl: "http://gw.local/v1",
      apiKey: "test-key",
      model: "test-model",
      timeoutMs: 5000,
      maxRetries: 2,
      concurrency: 4,
      maxTokens: 1024,
      embedBaseUrl: "",
      embedApiKey: "",
      embedModel: "test-embed",
      embedDim: 3,
      embeddingEnabled: state.embeddingEnabled,
      searchTimeoutMs: 3000,
      searchRateLimit: 20,
    },
  }),
}));

import {
  EMBED_SCOPE,
  embedTextForSearch,
  isAiCircuitOpen,
  markAiSuccess,
} from "@/lib/ai/client";
import { clearIntentCache, parseIntent } from "@/lib/search/intent";
import type { ParsedQuery } from "@/lib/search/types";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function embeddingResponse(values: number[]): Response {
  return jsonResponse({ data: [{ embedding: values }] });
}

function chatResponse(content: unknown): Response {
  return jsonResponse({
    choices: [
      { finish_reason: "stop", message: { content: JSON.stringify(content) } },
    ],
  });
}

function ruleFallback(text: string): ParsedQuery {
  return { keywords: text.split(/\s+/).filter(Boolean), parsedBy: "rule" };
}

describe("embedTextForSearch", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    markAiSuccess(EMBED_SCOPE);
    clearIntentCache();
    state.embeddingEnabled = true;
  });

  it("returns the vector and keeps the breaker closed on success", async () => {
    fetchMock.mockResolvedValue(embeddingResponse([0.1, 0.2, 0.3]));

    const vector = await embedTextForSearch("海边日落", 1000);

    expect(vector).toEqual([0.1, 0.2, 0.3]);
    expect(isAiCircuitOpen(EMBED_SCOPE)).toBe(false);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/embeddings");
  });

  it("opens its own breaker after five failures and then stops calling", async () => {
    fetchMock.mockImplementation(async () => new Response("gateway boom", { status: 500 }));

    for (let i = 0; i < 5; i += 1) {
      expect(await embedTextForSearch(`查询 ${i}`)).toBeNull();
    }
    expect(isAiCircuitOpen(EMBED_SCOPE)).toBe(true);

    fetchMock.mockClear();
    expect(await embedTextForSearch("熔断之后")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("counts a dimension mismatch as a failure", async () => {
    // 期望 3 维，实际 1 维：服务活着但不可用，同样不该反复重试。
    fetchMock.mockImplementation(async () => embeddingResponse([0.1]));

    for (let i = 0; i < 5; i += 1) {
      expect(await embedTextForSearch(`查询 ${i}`)).toBeNull();
    }

    expect(isAiCircuitOpen(EMBED_SCOPE)).toBe(true);
  });

  it("does not trip the breaker when embeddings are simply disabled", async () => {
    state.embeddingEnabled = false;

    for (let i = 0; i < 6; i += 1) {
      expect(await embedTextForSearch(`查询 ${i}`)).toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(isAiCircuitOpen(EMBED_SCOPE)).toBe(false);

    // 重新打开后应立刻恢复正常调用，不受之前那几次影响。
    state.embeddingEnabled = true;
    fetchMock.mockResolvedValue(embeddingResponse([0.4, 0.5, 0.6]));
    expect(await embedTextForSearch("恢复后")).toEqual([0.4, 0.5, 0.6]);
  });

  it("recovers automatically once the cooldown has passed", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(async () => new Response("gateway boom", { status: 500 }));
      for (let i = 0; i < 5; i += 1) {
        await embedTextForSearch(`查询 ${i}`);
      }
      expect(isAiCircuitOpen(EMBED_SCOPE)).toBe(true);

      vi.setSystemTime(Date.now() + 60_001);
      expect(isAiCircuitOpen(EMBED_SCOPE)).toBe(false);

      fetchMock.mockReset();
      fetchMock.mockResolvedValue(embeddingResponse([0.7, 0.8, 0.9]));
      expect(await embedTextForSearch("恢复之后")).toEqual([0.7, 0.8, 0.9]);
      expect(isAiCircuitOpen(EMBED_SCOPE)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves the LLM parser untouched while the embed breaker is open", async () => {
    fetchMock.mockImplementation(async () => new Response("gateway boom", { status: 500 }));
    for (let i = 0; i < 5; i += 1) {
      await embedTextForSearch(`查询 ${i}`);
    }
    expect(isAiCircuitOpen(EMBED_SCOPE)).toBe(true);

    fetchMock.mockReset();
    fetchMock.mockResolvedValue(
      chatResponse({ keywords: ["海边"], kind: null, semantic_query: "海边" }),
    );

    const parsed = await parseIntent("海边的东西", ruleFallback);

    expect(parsed.parsedBy).toBe("ai");
    expect(parsed.keywords).toEqual(["海边"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/chat/completions");
  });
});
