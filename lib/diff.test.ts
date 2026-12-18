import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDiff, prepareDiff } from "./diff";
import { toMarkdown } from "./report";
import { computeSavings } from "./savings";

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
