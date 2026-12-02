export type ParsedQuery = {
  keywords: string[];
  kind?: "image" | "video";
  from?: string;
  to?: string;
  /** 交给向量检索的净化语义串：去掉时间、类型和口语虚词后的内容描述 */
  semanticQuery?: string;
  /** 条件由谁产出，用于排查问题与后续评估解析质量 */
  parsedBy?: "ai" | "rule";
};
