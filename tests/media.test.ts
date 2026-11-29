import { describe, expect, it } from "vitest";
import { planFrames } from "@/lib/media/video";
import { extensionOf, kindFromExtension, mimeFromExtension } from "@/lib/media/kind";

const analysis = {
  imageMaxEdge: 2048,
  jpegQuality: 85,
  frameMaxEdge: 1280,
  maxFrames: 80,
  segmentMinutes: 10,
  sceneThreshold: 0.25,
};

describe("planFrames", () => {
  it("uses one segment for short videos", () => {
    const plan = planFrames(120, analysis);
    expect(plan).toHaveLength(1);
    expect(plan[0].timestamps.length).toBeGreaterThanOrEqual(4);
  });

  it("splits long videos into segments", () => {
    const plan = planFrames(35 * 60, analysis);
    expect(plan.length).toBe(4);
    expect(plan.every((s) => s.timestamps.length > 0)).toBe(true);
  });

  it("never exceeds max frames", () => {
    const plan = planFrames(5 * 3600, analysis);
    const total = plan.reduce((sum, s) => sum + s.timestamps.length, 0);
    expect(total).toBeLessThanOrEqual(analysis.maxFrames);
  });

  it("keeps timestamps inside duration", () => {
    const duration = 90;
    const plan = planFrames(duration, analysis);
    const all = plan.flatMap((s) => s.timestamps);
    expect(all.every((t) => t >= 0 && t <= duration)).toBe(true);
  });
});

describe("kind detection", () => {
  it("detects images and videos", () => {
    expect(extensionOf("a/b/photo.HEIC")).toBe("heic");
    expect(kindFromExtension("heic")).toBe("image");
    expect(kindFromExtension("mp4")).toBe("video");
    expect(kindFromExtension("exe")).toBeNull();
  });

  it("maps mime types", () => {
    expect(mimeFromExtension("mp4")).toBe("video/mp4");
    expect(mimeFromExtension("unknown")).toBe("application/octet-stream");
  });
});
