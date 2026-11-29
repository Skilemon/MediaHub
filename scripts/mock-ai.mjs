import http from "node:http";

const port = Number(process.env.MOCK_AI_PORT || 4010);

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function frameAnalysis(context) {
  const timeMatch = context.match(/第 (\d+:\d+)（第 (\d+) 秒）/);
  const prefix = timeMatch ? `第${timeMatch[1]}` : "画面";
  return {
    title: `${prefix}的测试画面`,
    summary: `这是本地 mock AI 生成的分析结果。${context.slice(0, 80)}`,
    category: "风景",
    tags: ["测试", "mock", "风景"],
    scene: "测试场景",
    objects: ["测试物体"],
    ocr_text: "",
    confidence: 0.9,
  };
}

function mergedAnalysis() {
  return {
    title: "测试视频合集",
    summary:
      "这是一段由本地 mock AI 生成的视频分析结果，用于验证分段抽帧、逐帧分析和全局摘要的完整链路。",
    category: "活动",
    tags: ["测试", "视频", "mock"],
    scene: "多个场景",
    objects: ["人物", "环境"],
    ocr_text: "",
    confidence: 0.88,
    timeline: [
      { time: "0:00", event: "视频开始" },
      { time: "0:05", event: "出现测试画面" },
      { time: "0:10", event: "视频结束" },
    ],
  };
}

function embedding(text) {
  let seed = 2166136261;
  for (const ch of text) {
    seed ^= ch.codePointAt(0);
    seed = Math.imul(seed, 16777619) >>> 0;
  }
  const vector = new Array(1024).fill(0);
  let state = seed || 1;
  for (let i = 0; i < vector.length; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    vector[i] = (state / 0xffffffff) * 2 - 1;
  }
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vector.map((v) => v / norm);
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    const bodyText = await readBody(req);
    const body = bodyText ? JSON.parse(bodyText) : {};

    if (req.url === "/v1/chat/completions") {
      const messages = body.messages || [];
      const content = messages[0]?.content;
      const text =
        typeof content === "string"
          ? content
          : Array.isArray(content)
            ? content.map((part) => part.text || "").join("\n")
            : "";
      const hasImage = Array.isArray(content)
        ? content.some((part) => part.type === "image_url")
        : false;
      const isMerge = text.includes("下面是一段视频");

      const analysis = isMerge ? mergedAnalysis() : frameAnalysis(text);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "mock",
          object: "chat.completion",
          model: body.model || "mock",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: JSON.stringify(analysis) },
              finish_reason: "stop",
            },
          ],
          usage: {
            prompt_tokens: hasImage ? 900 : 300,
            completion_tokens: 150,
            total_tokens: hasImage ? 1050 : 450,
          },
        }),
      );
      return;
    }

    if (req.url === "/v1/embeddings") {
      const input = typeof body.input === "string" ? body.input : JSON.stringify(body.input);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          object: "list",
          data: [{ object: "embedding", index: 0, embedding: embedding(input) }],
          model: body.model || "mock-embed",
          usage: { prompt_tokens: 10, total_tokens: 10 },
        }),
      );
      return;
    }

    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  } catch (error) {
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: String(error) }));
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`[mock-ai] listening on http://127.0.0.1:${port}/v1`);
});
