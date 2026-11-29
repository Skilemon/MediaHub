import { describe, expect, it } from "vitest";
import { detectOrgMention, parseQuery } from "@/lib/search/service";

describe("parseQuery", () => {
  it("extracts kind and keywords", () => {
    const parsed = parseQuery("测试 图片");
    expect(parsed.kind).toBe("image");
    expect(parsed.keywords).toContain("测试");
    expect(parsed.keywords).not.toContain("图片");
  });

  it("detects video keyword", () => {
    const parsed = parseQuery("海边日落的视频");
    expect(parsed.kind).toBe("video");
    expect(parsed.keywords.join("")).toContain("海边日落");
  });

  it("parses last month range", () => {
    const parsed = parseQuery("上个月的视频");
    expect(parsed.kind).toBe("video");
    expect(parsed.from).toBeTruthy();
    expect(parsed.to).toBeTruthy();
    expect(new Date(parsed.from!).getTime()).toBeLessThan(
      new Date(parsed.to!).getTime(),
    );
  });

  it("keeps residual phrase when only stopwords remain", () => {
    const parsed = parseQuery("找那个拍的东西");
    expect(parsed.keywords.length).toBeGreaterThan(0);
    expect(parsed.keywords.join("")).toContain("东西");
  });

  it("splits possessive particle", () => {
    const parsed = parseQuery("海边的日落");
    expect(parsed.keywords).toEqual(expect.arrayContaining(["海边", "日落"]));
  });

  it("caps keywords", () => {
    const parsed = parseQuery("a b c d e f g h i j k l");
    expect(parsed.keywords.length).toBeLessThanOrEqual(8);
  });
});


describe("detectOrgMention", () => {
  const orgs = [
    { id: "a", name: "A市融媒体中心", path: "/a/" },
    { id: "b", name: "B市融媒体中心", path: "/b/" },
    { id: "c", name: "自治区融媒体中心", path: "/c/" },
  ];

  it("detects org alias and removes it from the query", () => {
    const result = detectOrgMention("A市的女生视频", orgs);
    expect(result.orgIds).toEqual(["a"]);
    expect(result.orgNames).toEqual(["A市融媒体中心"]);
    expect(result.cleaned).not.toContain("A市");
    expect(result.cleaned).toContain("女生");
  });

  it("detects full org name", () => {
    const result = detectOrgMention("B市融媒体中心的视频", orgs);
    expect(result.orgIds).toEqual(["b"]);
  });

  it("ignores generic suffix aliases", () => {
    const result = detectOrgMention("中心里的女生", orgs);
    expect(result.orgIds).toEqual([]);
  });
});
