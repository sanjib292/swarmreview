import type { DiffFile } from "./diff";
import type { Finding } from "./types";

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

function matchFile(files: DiffFile[], file: string): DiffFile | undefined {
  if (!file) return files.length === 1 ? files[0] : undefined;
  const f = file.replace(/^[ab]\//, "").replace(/^\.\//, "");
  return (
    files.find((x) => x.path === f) ??
    files.find((x) => x.path.endsWith("/" + f) || f.endsWith("/" + x.path)) ??
    files.find((x) => x.path.split("/").pop() === f.split("/").pop()) ??
    (files.length === 1 && /^(unknown|n\/a|none|file)?$/i.test(f) ? files[0] : undefined)
  );
}

/**
 * False-positive guardrails. Models hallucinate files, lines and confidence.
 * - drop findings about files that are not in the diff
 * - drop empty/very low-confidence findings
 * - anchor the line by finding the model's evidence snippet in the diff
 * - otherwise snap the model's line to the nearest added line, else leave unanchored
 */
export function verifyFindings(
  findings: Finding[],
  files: DiffFile[],
): { kept: Finding[]; dropped: number } {
  const kept: Finding[] = [];
  let dropped = 0;
  for (const f of findings) {
    if (!f.description.trim() || (f.confidence !== undefined && f.confidence < 0.4)) {
      dropped++;
      continue;
    }
    if (files.length === 0) {
      kept.push({ ...f, verified: false });
      continue;
    }
    const file = matchFile(files, f.file);
    if (!file) {
      dropped++;
      continue;
    }
    let line: number | null = null;
    let verified = false;
    const ev = f.evidence ? norm(f.evidence) : "";
    if (ev.length >= 6) {
      const probe = ev.length > 60 ? ev.slice(0, 60) : ev;
      const hit =
        file.lines.find((l) => l.newNo !== null && l.kind === "add" && norm(l.text).includes(probe)) ??
        file.lines.find((l) => l.newNo !== null && norm(l.text).includes(probe));
      if (hit) {
        line = hit.newNo;
        verified = true;
      }
    }
    // Evidence that appears nowhere in the file's diff is a fabricated claim: drop it.
    // Paraphrased quotes survive if most of their identifiers/words are present in the file's diff text.
    if (ev.length >= 6 && !verified) {
      const hay = new Set(file.lines.flatMap((l) => norm(l.text).split(/[^a-z0-9_]+/)).filter((w) => w.length >= 3));
      const words = ev.split(/[^a-z0-9_]+/).filter((w) => w.length >= 3);
      const present = words.filter((w) => hay.has(w)).length;
      if (words.length > 0 && present / words.length < 0.7) {
        dropped++;
        continue;
      }
    }
    if (line === null && f.line !== null) {
      const changed = file.lines.filter((l) => l.kind === "add" && l.newNo !== null);
      let best: number | null = null;
      for (const l of changed) {
        if (best === null || Math.abs(l.newNo! - f.line) < Math.abs(best - f.line)) best = l.newNo;
      }
      if (best !== null && Math.abs(best - f.line) <= 3) line = best;
    }
    kept.push({ ...f, file: file.path, line, verified });
  }
  return { kept, dropped };
}
