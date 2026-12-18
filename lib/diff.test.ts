import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDiff, prepareDiff } from "./diff";
import { toMarkdown } from "./report";
import { computeSavings, describeCostDelta } from "./savings";
import { plainMessage, streamTitles } from "./preview";
import { friendlyError, FireworksError } from "./fireworks";

const D = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -10,3 +10,4 @@
 keep
-old
+new1
+new2
diff --git a/package-lock.json b/package-lock.json
--- a/package-lock.json
+++ b/package-lock.json
@@ -1,1 +1,1 @@
-a
+b
`;

test("parseDiff tracks old/new line numbers", () => {
  const [f] = parseDiff(D);
  assert.equal(f.path, "a.ts");
  const add = f.lines.filter((l) => l.kind === "add");
  assert.deepEqual(add.map((l) => l.newNo), [11, 12]);
  assert.equal(f.lines.find((l) => l.kind === "del")!.oldNo, 11);
});

test("prepareDiff drops lockfiles and truncates on file boundaries", () => {
  const p = prepareDiff(D, 10_000);
  assert.deepEqual(p.skippedFiles, ["package-lock.json"]);
  assert.ok(!p.diff.includes("package-lock"));
  const big = prepareDiff(D + D.replace(/a\.ts/g, "b.ts"), 150);
  assert.equal(big.truncated, true);
});

test("savings: parallel speedup and cost compare", () => {
  const s = (lat: number) => ({ model: "m", latencyMs: lat, promptTokens: 1000, completionTokens: 400, costUsd: 0.001, priceSource: "published" as const, dropped: 0 });
  const sv = computeSavings([s(2000), s(3000), s(1000), s(2000)], 3200);
  assert.equal(sv.sequentialMs, 8000);
  assert.ok(Math.abs(sv.parallelSpeedup - 2.5) < 1e-9);
  assert.ok(sv.baselineCost > sv.swarmCost && sv.costSavedPct > 80);
});

test("markdown report contains sections and anchors", () => {
  const sv = computeSavings([{ model: "m", latencyMs: 1000, promptTokens: 10, completionTokens: 10, costUsd: 0.0001, priceSource: "published" as const, dropped: 0 }], 1000);
  const md = toMarkdown({
    source: "x", mode: "demo", rawCount: 1, dropped: 0, savings: sv,
    stats: { security: { model: "m", latencyMs: 1000, promptTokens: 10, completionTokens: 10, costUsd: 0.0001, priceSource: "published" as const, dropped: 0 } },
    findings: [{ id: "f1", title: "T", severity: "high", file: "a.ts", line: 3, description: "D", fix: "F", agents: ["security"], evidence: "code()", verified: true }],
  });
  assert.match(md, /## High \(1\)/);
  assert.match(md, /`a\.ts:3`/);
  assert.match(md, /\*\*Fix:\*\* F/);
});

test("describeCostDelta: the real MoneyPrinterTurbo#1785 numbers read as 76% cheaper, never negative", () => {
  const d = describeCostDelta(0.0605, 0.2484);
  assert.equal(d.strong, "76%");
  assert.equal(d.rest, "cheaper than");
  assert.ok(d.savedPct > 75 && d.savedPct < 76);
  const user = describeCostDelta(0.063, 0.258);
  assert.equal(user.strong, "76%");
  assert.ok(!/[-~−]/.test(user.strong));
});

test("describeCostDelta: when swarm is pricier it says so instead of a negative or 0% saving", () => {
  const d = describeCostDelta(0.5, 0.0625);
  assert.equal(d.strong, "8.0×");
  assert.equal(d.rest, "more expensive than");
  assert.ok(!d.strong.includes("-"));
  assert.equal(describeCostDelta(0.1, 0.1).strong, "about the same");
  assert.equal(describeCostDelta(0.1, 0).strong, "n/a");
  assert.equal(describeCostDelta(NaN, 1).strong, "n/a");
});

test("computeSavings never returns a negative percent", () => {
  const dear = { model: "m", latencyMs: 1000, promptTokens: 1000, completionTokens: 1000, costUsd: 5, priceSource: "custom" as const, dropped: 0 };
  assert.equal(computeSavings([dear], 1000).costSavedPct, 0);
});

test("streamTitles extracts titles from partial JSON and hides raw text", () => {
  const partial = '{"findings":[{"title":"SQL injection in get()","severity":"critical","file":"a.ts"},{"title":"N+1 \\"posts\\" query","sev';
  assert.deepEqual(streamTitles(partial), ["SQL injection in get()", 'N+1 "posts" query']);
  assert.deepEqual(streamTitles('{"findings":[{"tit'), []);
  assert.deepEqual(streamTitles(""), []);
});

test("plainMessage never lets raw JSON reach the UI", () => {
  const raw = 'Fireworks 400: {"error":{"message":"max_tokens too large","code":"BAD","type":"invalid"}}';
  const out = plainMessage(raw);
  assert.ok(!/[{}"]/.test(out), out);
  assert.match(out, /Fireworks 400/);
  assert.match(out, /max_tokens too large/);
  assert.equal(plainMessage('{"foo":"bar"}').includes("{"), false);
  assert.equal(plainMessage("Plain message stays"), "Plain message stays");
});

test("friendlyError maps statuses and sanitises unknown bodies", () => {
  assert.match(friendlyError(new FireworksError("x", 401)), /rejected the API key/);
  assert.match(friendlyError(new FireworksError("x", 429)), /rate limit/);
  const odd = friendlyError(new FireworksError('Fireworks 418: {"error":{"message":"teapot"}}', 418));
  assert.ok(!/[{}]/.test(odd), odd);
});
