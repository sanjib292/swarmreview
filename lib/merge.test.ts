import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeFindings, parseFindings } from "./merge";
import { DEMO } from "./demo";
import type { AgentId } from "./types";

test("parseFindings tolerates fences, prose and bad severity", () => {
  const raw =
    'Sure!\n```json\n{"findings":[{"title":"A","severity":"HIGH","file":"a.ts","line":"7","description":"d","fix":"f"},{"title":"B","severity":"weird","file":"b.ts"},{"nope":1}]}\n```';
  const f = parseFindings(raw);
  assert.equal(f.length, 2);
  assert.equal(f[0].severity, "high");
  assert.equal(f[0].line, 7);
  assert.equal(f[1].severity, "medium");
  assert.equal(f[1].line, null);
});

test("parseFindings returns [] on garbage", () => {
  assert.deepEqual(parseFindings("no json here"), []);
  assert.deepEqual(parseFindings("{broken"), []);
});

test("merge dedupes across agents, keeps worst severity, ranks", () => {
  const base = { file: "a.ts", line: 10, fix: "x" };
  const merged = mergeFindings([
    { agent: "security", findings: [{ ...base, title: "SQL injection in query", severity: "critical", description: "string concatenation into SQL query" }] },
    { agent: "correctness", findings: [
      { ...base, line: 11, title: "SQL query built by concatenation", severity: "medium", description: "SQL injection via string concatenation in query" },
      { ...base, file: "b.ts", title: "Unrelated bug", severity: "low", description: "something else entirely" },
    ] },
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].severity, "critical");
  assert.deepEqual(merged[0].agents.sort(), ["correctness", "security"]);
  assert.equal(merged[1].file, "b.ts");
});

test("demo data merges to a ranked list with critical first", () => {
  const byAgent = (Object.keys(DEMO) as AgentId[]).map((agent) => ({ agent, findings: DEMO[agent].findings }));
  const raw = byAgent.reduce((n, a) => n + a.findings.length, 0);
  const merged = mergeFindings(byAgent);
  assert.ok(merged.length <= raw);
  assert.equal(merged[0].severity, "critical");
  const order = ["critical", "high", "medium", "low"];
  for (let i = 1; i < merged.length; i++) {
    assert.ok(order.indexOf(merged[i - 1].severity) <= order.indexOf(merged[i].severity));
  }
});

test("demo data actually dedupes at least one finding", () => {
  const byAgent = (Object.keys(DEMO) as AgentId[]).map((agent) => ({ agent, findings: DEMO[agent].findings }));
  const raw = byAgent.reduce((n, a) => n + a.findings.length, 0);
  assert.ok(mergeFindings(byAgent).length < raw);
});
