import { beforeEach, describe, expect, it, vi } from "vitest";

const { chatMock, state, markFailureMock } = vi.hoisted(() => ({
  chatMock: vi.fn(),
  markFailureMock: vi.fn(),
  state: { circuitOpen: false },
}));

vi.mock("@/lib/config", () => ({
  getConfig: () => ({
    ai: {
      baseUrl: "http://127.0.0.1:9999/v1",
      model: "test-model",
      searchTimeoutMs: 3000,
      searchRateLimit: 20,
    },
  }),
}));

vi.mock("@/lib/ai/client", () => ({
  chat: (...args: unknown[]) => chatMock(...args),
  embedText: async () => null,
  embedTextForSearch: async () => null,
  extractJson: (text: string) => {
    try {
      return JSON.parse(text);
    } catch {
      const start = text.indexOf("{");
      const end = text.lastIndexOf("}");
      if (start < 0 || end <= start) return null;
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        return null;
      }
    }
  },
  isAiConfigured: () => true,
  isAiCircuitOpen: () => state.circuitOpen,
  markAiFailure: markFailureMock,
  markAiSuccess: vi.fn(),
}));

import { clearIntentCache, parseIntent } from "@/lib/search/intent";
import { parseQuery } from "@/lib/search/service";
import type { ParsedQuery } from "@/lib/search/types";

function ruleFallback(text: string): ParsedQuery {
  return {
    keywords: text.split(/\s+/).filter(Boolean),
    parsedBy: "rule",
  };
}

describe("parseIntent", () => {
  beforeEach(() => {
    clearIntentCache();
    chatMock.mockReset();
    markFailureMock.mockReset();
    state.circuitOpen = false;
  });

  it("takes kind, keywords and range from the model", async () => {
    chatMock.mockResolvedValue({
      content: JSON.stringify({
        keywords: ["海边", "日落"],
        kind: "video",
        from: "2026-07-01",
        to: "2026-07-31",
        semantic_query: "海边日落景色",
      }),
    });

    const parsed = await parseIntent("上个月在海边拍的日落视频", ruleFallback);

    expect(parsed.parsedBy).toBe("ai");
    expect(parsed.kind).toBe("video");
    expect(parsed.keywords).toEqual(["海边", "日落"]);
    expect(parsed.semanticQuery).toBe("海边日落景色");
    expect(new Date(parsed.from!).getDate()).toBe(1);
  });

  it("leaves kind unset when the model returns null", async () => {
    chatMock.mockResolvedValue({
      content: JSON.stringify({ keywords: ["素材"], kind: null }),
    });

    const parsed = await parseIntent("图片和视频素材", ruleFallback);

    expect(parsed.kind).toBeUndefined();
    expect(parsed.keywords).toEqual(["素材"]);
  });

  it("falls back to rule parsing when the model fails", async () => {
    chatMock.mockRejectedValue(new Error("gateway 500"));

    const parsed = await parseIntent("测试 图片", ruleFallback);

    expect(parsed.parsedBy).toBe("rule");
    expect(parsed.keywords).toEqual(["测试", "图片"]);
    expect(markFailureMock).toHaveBeenCalled();
  });

  it("falls back when the payload is unusable", async () => {
    chatMock.mockResolvedValue({ content: "抱歉，我无法理解" });

    const parsed = await parseIntent("海边", ruleFallback);

    expect(parsed.parsedBy).toBe("rule");
  });

  it("falls back when the model returns no usable condition", async () => {
    chatMock.mockResolvedValue({ content: JSON.stringify({ keywords: [] }) });

    const parsed = await parseIntent("海边", ruleFallback);

    expect(parsed.parsedBy).toBe("rule");
  });

  it("caches results so repeated queries skip the model", async () => {
    chatMock.mockResolvedValue({
      content: JSON.stringify({ keywords: ["海边"] }),
    });

    await parseIntent("海边", ruleFallback);
    const second = await parseIntent("海边", ruleFallback);

    expect(chatMock).toHaveBeenCalledTimes(1);
    expect(second.parsedBy).toBe("ai");
  });

  it("skips the model entirely while the breaker is open", async () => {
    state.circuitOpen = true;

    const parsed = await parseIntent("海边", ruleFallback);

    expect(chatMock).not.toHaveBeenCalled();
    expect(parsed.parsedBy).toBe("rule");
  });

  it("extends an end date to the last millisecond of that day", async () => {
    chatMock.mockResolvedValue({
      content: JSON.stringify({
        keywords: ["活动"],
        from: "2026-08-01",
        to: "2026-08-01",
      }),
    });

    const parsed = await parseIntent("8 月 1 日的活动", ruleFallback);
    const end = new Date(parsed.to!);

    expect(end.getHours()).toBe(23);
    expect(end.getMinutes()).toBe(59);
    expect(end.getSeconds()).toBe(59);
  });

  it("drops malformed dates instead of crashing", async () => {
    chatMock.mockResolvedValue({
      content: JSON.stringify({ keywords: ["活动"], from: "上个月", to: "2026-13-45" }),
    });

    const parsed = await parseIntent("上个月的活动", ruleFallback);

    expect(parsed.from).toBeUndefined();
    expect(parsed.to).toBeUndefined();
  });

  it("integrates with the rule parser as fallback", async () => {
    chatMock.mockRejectedValue(new Error("timeout"));

    const parsed = await parseIntent("上个月的视频", parseQuery);

    expect(parsed.parsedBy).toBe("rule");
    expect(parsed.kind).toBe("video");
    expect(parsed.from).toBeTruthy();
  });
});
