import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { startMock } from "../scripts/mock-fireworks";
import { streamChat } from "./fireworks";
import { priceFor, agentTimeoutMs, candidatesFor, clearModelCache, listModels } from "./models";
import { parseFindings } from "./merge";
import { parseDiff } from "./diff";
import { verifyFindings } from "./verify";
import { SAMPLE_DIFF } from "./demo";

let server: Server;
const cfg = { key: "mock", base: "http://localhost:4019/inference/v1" };
before(async () => {
  server = await startMock(4019, { hallucinate: true });
});
after(() => server.close());

test("model listing + routing picks strong/fast models from the account", async () => {
  clearModelCache();
  const ids = await listModels(cfg);
  assert.equal(ids?.length, 2);
  assert.ok(candidatesFor("security", ids)[0].includes("70b"));
  assert.ok(candidatesFor("tests", ids)[0].includes("8b"));
});

test("bad key => listing null, defaults used", async () => {
  clearModelCache();
  assert.equal(await listModels({ ...cfg, key: "wrong" }), null);
  clearModelCache();
});

test("streamChat streams tokens, reads usage, and fails over from a missing model", async () => {
  const tokens: string[] = [];
  const r = await streamChat({
    cfg,
    models: ["accounts/fireworks/models/not-deployed", "accounts/fireworks/models/llama-v3p3-70b-instruct"],
    system: "You are the security specialist",
    user: "x",
    onToken: (t) => tokens.push(t),
  });
  assert.ok(tokens.length > 5);
  assert.ok(r.model.includes("70b"));
  assert.equal(r.promptTokens, 1200);
  const f = parseFindings(r.text);
  assert.ok(f.length >= 5);
});

test("auth failure surfaces as a friendly error, no failover", async () => {
  await assert.rejects(
    streamChat({ cfg: { ...cfg, key: "nope" }, models: ["a", "b"], system: "s", user: "u", onToken: () => {} }),
    /401/,
  );
});

test("guardrails drop hallucinated files and low confidence, anchor real lines by evidence", async () => {
  const r = await streamChat({ cfg, models: ["accounts/fireworks/models/llama-v3p3-70b-instruct"], system: "the security specialist", user: "x", onToken: () => {} });
  const { kept, dropped } = verifyFindings(parseFindings(r.text), parseDiff(SAMPLE_DIFF));
  assert.equal(dropped, 2);
  const sqli = kept.find((f) => f.title.startsWith("SQL injection"))!;
  assert.equal(sqli.verified, true);
  const lines = parseDiff(SAMPLE_DIFF)[0].lines;
  const hit = lines.find((l) => l.newNo === sqli.line)!;
  assert.ok(hit.text.includes("req.params.id"));
});

test("evidence that is not in the diff is dropped; paraphrased evidence is kept unanchored", () => {
  const files = parseDiff(SAMPLE_DIFF);
  const base = { severity: "high" as const, file: "src/api/orders.ts", line: null, description: "d", fix: "f" };
  const { kept, dropped } = verifyFindings(
    [
      { ...base, title: "fake", evidence: "await redis.flushAll(everything)" },
      { ...base, title: "paraphrase", evidence: "exec(\"pdfgen --order \" + req.query.id)" },
    ],
    files,
  );
  assert.equal(dropped, 1);
  assert.equal(kept[0].title, "paraphrase");
});

test("agentTimeoutMs is always an integer (setTimeout rejects fractions) and capped", () => {
  for (const n of [0, 1, 921, 922, 2881, 59_999, 60_000, 10_000_000]) {
    const t = agentTimeoutMs(n);
    assert.ok(Number.isInteger(t) && t >= 25_000 && t <= 80_000, `n=${n} t=${t}`);
  }
});

test("pricing: published rates for the routed GLM models, estimates labelled, env override wins", () => {
  assert.deepEqual(priceFor("accounts/fireworks/models/glm-5p3-flash"), { in: 0.15, out: 0.5, source: "published" });
  assert.deepEqual(priceFor("glm-5p3"), { in: 1.4, out: 4.4, source: "published" });
  assert.equal(priceFor("some-unknown-70b-model").source, "estimate");
  process.env.FIREWORKS_PRICE_IN = "1";
  process.env.FIREWORKS_PRICE_OUT = "2";
  assert.equal(priceFor("glm-5p3").source, "custom");
  delete process.env.FIREWORKS_PRICE_IN;
  delete process.env.FIREWORKS_PRICE_OUT;
});
