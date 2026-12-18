export type LineKind = "add" | "del" | "ctx" | "hunk";

export interface DiffLine {
  kind: LineKind;
  oldNo: number | null;
  newNo: number | null;
  text: string;
}

export interface DiffFile {
  path: string;
  lines: DiffLine[];
}

const NOISE = [
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|go\.sum)$/,
  /\.min\.(js|css)$/,
  /\.(png|jpe?g|gif|webp|ico|svg|pdf|woff2?|map)$/i,
  /(^|\/)(dist|build|\.next|node_modules|vendor)\//,
];

export function isNoise(path: string): boolean {
  return NOISE.some((r) => r.test(path));
}

/** Split a unified diff into per-file chunks (raw text). */
export function splitFiles(diff: string): { path: string; text: string }[] {
  const parts = diff.split(/^(?=diff --git )/m).filter((p) => p.trim());
  return parts.map((text) => {
    const m = text.match(/^diff --git a\/(.+?) b\/(.+)$/m);
    const plus = text.match(/^\+\+\+ b\/(.+)$/m);
    return { path: plus?.[1] ?? m?.[2] ?? "unknown", text };
  });
}

/** Drop lockfiles/minified/binary noise, then cut at a file boundary under maxChars. */
export function prepareDiff(
  diff: string,
  maxChars: number,
): { diff: string; skippedFiles: string[]; truncated: boolean } {
  const files = splitFiles(diff);
  if (files.length === 0) return { diff: diff.slice(0, maxChars), skippedFiles: [], truncated: diff.length > maxChars };
  const skipped: string[] = [];
  const kept: string[] = [];
  let size = 0;
  let truncated = false;
  for (const f of files) {
    if (isNoise(f.path)) {
      skipped.push(f.path);
      continue;
    }
    if (size + f.text.length > maxChars) {
      if (kept.length === 0) {
        kept.push(f.text.slice(0, maxChars));
        size = maxChars;
      }
      truncated = true;
      skipped.push(f.path);
      continue;
    }
    kept.push(f.text);
    size += f.text.length;
  }
  return { diff: kept.join(""), skippedFiles: skipped, truncated };
}

export function parseDiff(diff: string): DiffFile[] {
  const out: DiffFile[] = [];
  for (const chunk of splitFiles(diff)) {
    const lines: DiffLine[] = [];
    let oldNo = 0;
    let newNo = 0;
    let inHunk = false;
    for (const raw of chunk.text.split("\n")) {
      const h = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (h) {
        oldNo = Number(h[1]);
        newNo = Number(h[2]);
        inHunk = true;
        lines.push({ kind: "hunk", oldNo: null, newNo: null, text: raw });
        continue;
      }
      if (!inHunk) continue;
      if (raw.startsWith("+")) lines.push({ kind: "add", oldNo: null, newNo: newNo++, text: raw.slice(1) });
      else if (raw.startsWith("-")) lines.push({ kind: "del", oldNo: oldNo++, newNo: null, text: raw.slice(1) });
      else if (raw.startsWith(" ")) lines.push({ kind: "ctx", oldNo: oldNo++, newNo: newNo++, text: raw.slice(1) });
      // "\ No newline at end of file" and blanks at chunk end are ignored
    }
    out.push({ path: chunk.path, lines });
  }
  return out;
}
