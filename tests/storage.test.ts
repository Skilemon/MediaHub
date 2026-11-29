import { describe, expect, it } from "vitest";
import { safeJoin } from "@/lib/storage/local";

describe("safeJoin", () => {
  it("allows paths inside the root", () => {
    expect(safeJoin("/data/media", "a/b.webp")).toBe("/data/media/a/b.webp");
  });

  it("blocks traversal", () => {
    expect(() => safeJoin("/data/media", "../etc/passwd")).toThrow();
    expect(() => safeJoin("/data/media", "/etc/passwd")).toThrow();
  });

  it("blocks lookalike prefix", () => {
    expect(() => safeJoin("/data/media", "../media-evil/x")).toThrow();
  });
});
