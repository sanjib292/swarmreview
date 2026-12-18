import type { AgentId, Finding, MergedFinding, Severity } from "./types";

const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const SEVERITIES = new Set<string>(["critical", "high", "medium", "low"]);

/** Pull a findings array out of raw model text. Tolerates fences and prose. */
export function parseFindings(raw: string): Finding[] {
  return tryParseFindings(raw) ?? [];
}

/** Like parseFindings but returns null when no valid findings JSON could be found (so callers can tell "none" from "garbage"). */
export function tryParseFindings(raw: string): Finding[] | null {
  const text = raw.replace(/```(?:json)?/gi, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const list = (parsed as { findings?: unknown })?.findings;
  if (!Array.isArray(list)) return null;
  const out: Finding[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const f = item as Record<string, unknown>;
    if (typeof f.title !== "string" || !f.title.trim()) continue;
    const sev = String(f.severity ?? "").toLowerCase();
    const lineNum = Number(f.line);
    out.push({
      title: f.title.trim().slice(0, 140),
      severity: (SEVERITIES.has(sev) ? sev : "medium") as Severity,
      file: typeof f.file === "string" ? f.file : "unknown",
      line: Number.isFinite(lineNum) && lineNum > 0 ? Math.floor(lineNum) : null,
      description: typeof f.description === "string" ? f.description : "",
      fix: typeof f.fix === "string" ? f.fix : "",
      evidence: typeof f.evidence === "string" && f.evidence.trim() ? f.evidence.trim() : undefined,
      confidence:
        typeof f.confidence === "number" && f.confidence >= 0 && f.confidence <= 1 ? f.confidence : undefined,
    });
  }
  return out;
}

function tokens(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2),
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

function isDuplicate(a: Finding, b: Finding): boolean {
  if (a.file !== b.file) return false;
  const nearLine =
    a.line !== null && b.line !== null ? Math.abs(a.line - b.line) <= 3 : true;
  if (!nearLine) return false;
  const sim = jaccard(
    tokens(`${a.title} ${a.description}`),
    tokens(`${b.title} ${b.description}`),
  );
  const sameLine = a.line !== null && a.line === b.line;
  return sim >= 0.5 || (sameLine && sim >= 0.25);
}

/** Merge per-agent findings: dedupe near-identical ones, keep the worst severity, rank. */
export function mergeFindings(
  byAgent: { agent: AgentId; findings: Finding[] }[],
): MergedFinding[] {
  const merged: MergedFinding[] = [];
  for (const { agent, findings } of byAgent) {
    for (const f of findings) {
      const hit = merged.find((m) => isDuplicate(m, f));
      if (hit) {
        if (!hit.agents.includes(agent)) hit.agents.push(agent);
        if (RANK[f.severity] < RANK[hit.severity]) hit.severity = f.severity;
        if (f.fix.length > hit.fix.length) hit.fix = f.fix;
        if (f.verified && !hit.verified) {
          hit.verified = true;
          hit.line = f.line;
        }
        if (f.description.length > hit.description.length) hit.description = f.description;
      } else {
        merged.push({ ...f, id: "", agents: [agent] });
      }
    }
  }
  merged.sort(
    (a, b) =>
      RANK[a.severity] - RANK[b.severity] ||
      b.agents.length - a.agents.length ||
      a.file.localeCompare(b.file) ||
      (a.line ?? 0) - (b.line ?? 0),
  );
  merged.forEach((m, i) => (m.id = `f${i + 1}`));
  return merged;
}
