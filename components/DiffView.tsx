"use client";

import { Fragment, useMemo } from "react";
import { parseDiff } from "@/lib/diff";
import type { MergedFinding, Severity } from "@/lib/types";

const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const TOKEN =
  /(\/\/.*$|#.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|\b(const|let|var|function|return|if|else|for|while|await|async|import|from|export|new|class|throw|try|catch|def|self|None|True|False|null|undefined|true|false|SELECT|FROM|WHERE)\b|\b(\d+(?:\.\d+)?)\b/g;

export function highlight(text: string) {
  const out: React.ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(TOKEN)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push(text.slice(last, idx));
    const cls = m[1] ? "tk-c" : m[2] ? "tk-s" : m[3] ? "tk-k" : "tk-n";
    out.push(
      <span key={i++} className={cls}>
        {m[0]}
      </span>,
    );
    last = idx + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export const lineId = (file: string, line: number) => `L-${file.replace(/[^a-z0-9]/gi, "_")}-${line}`;

export function DiffView({ diff, findings, flash }: { diff: string; findings: MergedFinding[] | null; flash: string | null }) {
  const files = useMemo(() => parseDiff(diff), [diff]);
  const marks = useMemo(() => {
    const m = new Map<string, MergedFinding[]>();
    for (const f of findings ?? []) {
      if (f.line === null) continue;
      const k = `${f.file}:${f.line}`;
      m.set(k, [...(m.get(k) ?? []), f].sort((a, b) => RANK[a.severity] - RANK[b.severity]));
    }
    return m;
  }, [findings]);

  if (files.length === 0) return <p className="muted">No parsable hunks in this diff.</p>;
  return (
    <div className="diff" role="region" aria-label="Diff with finding markers" tabIndex={0}>
      {files.map((f) => (
        <Fragment key={f.path}>
          <div className="diff-file">{f.path}</div>
          <table>
            <tbody>
              {f.lines.map((l, i) => {
                if (l.kind === "hunk")
                  return (
                    <tr key={i} className="hunk">
                      <td colSpan={4}>{l.text}</td>
                    </tr>
                  );
                const here = l.newNo !== null ? marks.get(`${f.path}:${l.newNo}`) : undefined;
                const id = l.newNo !== null ? lineId(f.path, l.newNo) : undefined;
                return (
                  <tr
                    key={i}
                    id={id}
                    className={`dl ${l.kind} ${here ? `marked sev-${here[0].severity}` : ""} ${flash === id ? "flash" : ""}`}
                  >
                    <td className="no">{l.oldNo ?? ""}</td>
                    <td className="no">{l.newNo ?? ""}</td>
                    <td className="mk">
                      {here && (
                        <span className={`pin ${here[0].severity}`} title={here.map((h) => h.title).join("\n")} aria-label={`${here.length} finding(s) on this line`}>
                          {here.length}
                        </span>
                      )}
                    </td>
                    <td className="code">
                      <span className="sign">{l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}</span>
                      {highlight(l.text)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Fragment>
      ))}
    </div>
  );
}
