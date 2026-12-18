/**
 * Local stand-in for the Fireworks OpenAI-compatible API, so the LIVE code path
 * (model listing, SSE streaming, usage, failover, JSON parsing, guardrails) can be tested without a key.
 *   npm run mock   ->  http://localhost:4010/inference/v1
 * Then:  FIREWORKS_API_KEY=mock FIREWORKS_BASE_URL=http://localhost:4010/inference/v1 npm run dev
 */
import { createServer, type Server } from "node:http";
import { DEMO } from "../lib/demo";
import type { AgentId } from "../lib/types";

export const MOCK_MODELS = [
  "accounts/fireworks/models/llama-v3p3-70b-instruct",
  "accounts/fireworks/models/llama-v3p1-8b-instruct",
];

export function startMock(port = 4010, opts: { hallucinate?: boolean } = {}): Promise<Server> {
  const server = createServer(async (req, res) => {
    const url = req.url ?? "";
    if (req.headers.authorization !== "Bearer mock") {
      res.writeHead(401, { "Content-Type": "application/json" }).end('{"error":{"message":"bad key"}}');
      return;
    }
    if (req.method === "GET" && url.endsWith("/models")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: MOCK_MODELS.map((id) => ({ id })) }));
      return;
    }
    if (req.method === "POST" && url.endsWith("/chat/completions")) {
      let raw = "";
      for await (const c of req) raw += c;
      const body = JSON.parse(raw);
      if (!MOCK_MODELS.includes(body.model)) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end('{"error":{"message":"Model not found, inaccessible, and/or not deployed","code":"NOT_FOUND"}}');
        return;
      }
      const sys: string = body.messages[0].content;
      const agent = (["security", "performance", "correctness", "tests"] as AgentId[]).find((a) =>
        sys.toLowerCase().includes(`the ${a} specialist`),
      )!;
      const findings = [...DEMO[agent].findings];
      if (opts.hallucinate) {
        findings.push(
          { title: "Imaginary bug in ghost file", severity: "critical", file: "src/does/not/exist.ts", line: 3, description: "made up", fix: "n/a", confidence: 0.95 },
          { title: "Unsure maybe issue", severity: "low", file: "src/api/orders.ts", line: 5, description: "perhaps something", fix: "n/a", confidence: 0.1 },
        );
      }
      // Model wraps JSON in a markdown fence + prose, like real models do
      const text = "Here is my review:\n```json\n" + JSON.stringify({ findings }) + "\n```";
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const chunks = text.match(/[\s\S]{1,24}/g)!;
      for (const c of chunks) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`);
        await new Promise((r) => setTimeout(r, 4));
      }
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {} }], usage: { prompt_tokens: 1200, completion_tokens: Math.ceil(text.length / 4) } })}\n\n`);
      res.end("data: [DONE]\n\n");
      return;
    }
    res.writeHead(404).end();
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

if (process.argv[1]?.endsWith("mock-fireworks.ts")) {
  const port = Number(process.env.MOCK_PORT ?? 4010);
  startMock(port, { hallucinate: process.env.MOCK_HALLUCINATE === "1" }).then(() =>
    console.log(`mock Fireworks on http://localhost:${port}/inference/v1  (key: mock)`),
  );
}
