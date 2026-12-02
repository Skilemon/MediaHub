import { describe, expect, it } from "vitest";
import { compactFramesForPrompt, FRAME_PROMPT_BUDGET } from "@/lib/ai/client";
import {
  formatTimecode,
  parseTimecode,
  resolveSeekSeconds,
  SEEK_MIN_SECONDS,
} from "@/lib/media/timecode";
import { normalizeAnalysis, type MediaAnalysis } from "@/lib/ai/client";

function makeFrame(time: number, overrides: Partial<MediaAnalysis> = {}) {
  return {
    time,
    analysis: {
      title: "海边日落",
      summary: "画面是黄昏时分的海岸线，浪花拍打礁石，远处有渔船返航。".repeat(4),
      category: "风景",
      tags: ["海边", "日落", "礁石", "渔船", "黄昏"],
      scene: "海岸",
      objects: ["礁石", "渔船", "海鸥"],
      ocrText: "SLOW DOWN 危险区域请勿靠近".repeat(4),
      confidence: 0.8,
      timeline: [],
      ...overrides,
    },
  };
}

describe("时间码解析", () => {
  it("识别常见的 mm:ss 变体", () => {
    expect(parseTimecode("1:05")).toBe(65);
    expect(parseTimecode("01:05")).toBe(65);
    expect(parseTimecode("1:5")).toBe(65);
    expect(parseTimecode("0:00")).toBe(0);
    expect(parseTimecode("1:02:03")).toBe(3723);
  });

  it("识别纯秒数与中文写法", () => {
    expect(parseTimecode("65")).toBe(65);
    expect(parseTimecode(75)).toBe(75);
    expect(parseTimecode("1分30秒")).toBe(90);
    expect(parseTimecode("2小时05分")).toBe(7500);
  });

  it("无法定位的写法返回 null", () => {
    expect(parseTimecode("mm:ss")).toBeNull();
    expect(parseTimecode("")).toBeNull();
    expect(parseTimecode("第3分钟")).toBeNull();
    expect(parseTimecode("高潮部分")).toBeNull();
    expect(parseTimecode(Number.NaN)).toBeNull();
    expect(parseTimecode(-5)).toBeNull();
  });

  it("格式化为 m:ss 与 h:mm:ss", () => {
    expect(formatTimecode(65)).toBe("1:05");
    expect(formatTimecode(5)).toBe("0:05");
    expect(formatTimecode(3723)).toBe("1:02:03");
  });
});

describe("关键时间点规整", () => {
  it("按时间升序排列，并统一格式", () => {
    const result = normalizeAnalysis({
      timeline: [
        { time: "2:30", event: "人物入镜" },
        { time: "0:10", event: "片头" },
        { time: "1:5", event: "转场" },
      ],
    });
    expect(result.timeline).toEqual([
      { time: "0:10", event: "片头" },
      { time: "1:05", event: "转场" },
      { time: "2:30", event: "人物入镜" },
    ]);
  });

  it("丢弃解析不出的时间点，而不是原样保留", () => {
    const result = normalizeAnalysis({
      timeline: [
        { time: "mm:ss", event: "模板回吐" },
        { time: "0:20", event: "有效点" },
        { time: "未知", event: "无效" },
      ],
    });
    expect(result.timeline).toEqual([{ time: "0:20", event: "有效点" }]);
  });

  it("同一秒只保留第一条，且上限 24 条", () => {
    const duplicated = normalizeAnalysis({
      timeline: [
        { time: "0:30", event: "第一次" },
        { time: "0:30", event: "重复报点" },
      ],
    });
    expect(duplicated.timeline).toEqual([{ time: "0:30", event: "第一次" }]);

    const many = normalizeAnalysis({
      timeline: Array.from({ length: 40 }, (_, i) => ({ time: `${i * 10}`, event: `事件${i}` })),
    });
    expect(many.timeline).toHaveLength(24);
  });

  it("缺省时返回空数组，不报错", () => {
    expect(normalizeAnalysis({}).timeline).toEqual([]);
    expect(normalizeAnalysis(null).timeline).toEqual([]);
  });
});

describe("跳转秒数换算", () => {
  it("正常换算成秒", () => {
    expect(resolveSeekSeconds("1:35", 120)).toBe(95);
    expect(resolveSeekSeconds("0:30", 120)).toBe(30);
  });

  it("超出时长时收敛到末尾留 0.1 秒余量", () => {
    expect(resolveSeekSeconds("5:00", 120)).toBeCloseTo(119.9, 5);
    expect(resolveSeekSeconds("10:00", 120)).toBeCloseTo(119.9, 5);
  });

  it("duration 未就绪（NaN）时不做 clamp", () => {
    // Math.min(t, NaN - 0.1) 会得到 NaN，赋值会被浏览器静默忽略。
    expect(resolveSeekSeconds("1:35", Number.NaN)).toBe(95);
    expect(resolveSeekSeconds("1:35", Number.POSITIVE_INFINITY)).toBe(95);
    expect(resolveSeekSeconds("1:35", 0)).toBe(95);
  });

  it("零点抬到最小秒数，绕过 currentTime=0 不重绘", () => {
    expect(resolveSeekSeconds("0:00", 120)).toBe(SEEK_MIN_SECONDS);
    expect(resolveSeekSeconds("0", Number.NaN)).toBe(SEEK_MIN_SECONDS);
  });

  it("解析不出的时间码返回 null", () => {
    expect(resolveSeekSeconds("mm:ss", 120)).toBeNull();
    expect(resolveSeekSeconds("高潮部分", 120)).toBeNull();
  });
});

describe("帧分析压入 prompt 预算", () => {
  it("短视频不丢帧，且输出是合法 JSON", () => {
    const frames = Array.from({ length: 12 }, (_, i) => makeFrame(i * 30));
    const text = compactFramesForPrompt(frames);
    const parsed = JSON.parse(text) as Array<{ t: number }>;
    expect(parsed).toHaveLength(12);
    expect(parsed[11].t).toBe(330);
  });

  it("长视频压到预算内，且不截断尾部帧", () => {
    const frames = Array.from({ length: 72 }, (_, i) => makeFrame(i * 100));
    const text = compactFramesForPrompt(frames);
    expect(text.length).toBeLessThanOrEqual(FRAME_PROMPT_BUDGET);

    // 关键回归：旧实现 slice 在这里会把最后一段时间整段丢掉。
    const parsed = JSON.parse(text) as Array<{ t: number }>;
    expect(parsed).toHaveLength(72);
    expect(parsed[parsed.length - 1].t).toBe(71 * 100);
  });

  it("预算内的每帧仍保留可读摘要", () => {
    const frames = Array.from({ length: 72 }, (_, i) => makeFrame(i * 100));
    const parsed = JSON.parse(compactFramesForPrompt(frames)) as Array<{ summary: string }>;
    for (const frame of parsed) {
      expect(frame.summary.length).toBeGreaterThanOrEqual(60);
    }
  });

  it("内容含大量转义字符时靠回缩限额装下，不丢帧", () => {
    // 引号、换行在 JSON 里会膨胀成 \" 和 \n，按原字符数估的预算会低估真实长度。
    // 这一档必须靠迭代收敛压下来，直接抽稀会白丢一批帧。
    const noisy = '他说"这里很危险"\n别靠近\\注意'.repeat(30);
    const frames = Array.from({ length: 72 }, (_, i) =>
      makeFrame(i * 100, { summary: noisy, ocrText: noisy }),
    );
    const text = compactFramesForPrompt(frames);
    expect(text.length).toBeLessThanOrEqual(FRAME_PROMPT_BUDGET);

    const parsed = JSON.parse(text) as Array<{ t: number; summary: string }>;
    expect(parsed).toHaveLength(72);
    expect(parsed[71].t).toBe(7100);
    expect(parsed[0].summary.length).toBeGreaterThanOrEqual(60);
  });

  it("帧数多到塞不下时才均匀抽稀，首尾必留", () => {
    const frames = Array.from({ length: 400 }, (_, i) =>
      makeFrame(i * 10, {
        title: "很长的标题".repeat(6),
        tags: Array.from({ length: 8 }, (_, j) => `标签${j}${"字".repeat(6)}`),
        objects: Array.from({ length: 12 }, (_, j) => `物体${j}${"字".repeat(6)}`),
      }),
    );
    const text = compactFramesForPrompt(frames);
    expect(text.length).toBeLessThanOrEqual(FRAME_PROMPT_BUDGET);

    const parsed = JSON.parse(text) as Array<{ t: number }>;
    expect(parsed.length).toBeGreaterThan(2);
    expect(parsed[0].t).toBe(0);
    expect(parsed[parsed.length - 1].t).toBe(399 * 10);
  });

  it("空帧数组返回空 JSON 数组", () => {
    expect(compactFramesForPrompt([])).toBe("[]");
  });
});
