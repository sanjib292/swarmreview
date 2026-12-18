"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DiffView, lineId } from "@/components/DiffView";
import { SwarmViz, type VizStatus } from "@/components/SwarmViz";
import { AGENTS } from "@/lib/agents";
import { SAMPLE_DIFF } from "@/lib/demo";
import { toMarkdown, shareText, type ReportInput } from "@/lib/report";
import { plainMessage, streamTitles } from "@/lib/preview";
import { BASELINE, computeSavings, describeCostDelta } from "@/lib/savings";
import type { AgentId, AgentStats, MergedFinding, ReviewEvent, Severity } from "@/lib/types";

type AgentState = { status: VizStatus; stream: string; count: number; model: string; stats?: AgentStats; error?: string; latencyMs?: number };
type Health = { live: boolean; reason?: string; routing?: Record<string, string> } | null;

const blank = (): Record<AgentId, AgentState> => ({
  security: { status: "idle", stream: "", count: 0, model: "" },
  performance: { status: "idle", stream: "", count: 0, model: "" },
  correctness: { status: "idle", stream: "", count: 0, model: "" },
  tests: { status: "idle", stream: "", count: 0, model: "" },
});

const usd = (n: number) => (n < 0.01 ? `$${n.toFixed(5)}` : `$${n.toFixed(3)}`);
const secs = (ms?: number) => (ms === undefined ? "–" : `${(ms / 1000).toFixed(1)}s`);
const SEVS: Severity[] = ["critical", "high", "medium", "low"];

export default function Home() {
  const [tab, setTab] = useState<"diff" | "pr">("diff");
  const [diff, setDiff] = useState("");
  const [prUrl, setPrUrl] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [notices, setNotices] = useState<string[]>([]);
  const [health, setHealth] = useState<Health>(null);
  const [meta, setMeta] = useState<{ mode: "live" | "demo"; source: string; diff: string; skipped: string[] } | null>(null);
  const [agents, setAgents] = useState(blank());
  const [findings, setFindings] = useState<MergedFinding[] | null>(null);
  const [summary, setSummary] = useState<{ raw: number; dropped: number; wall: number } | null>(null);
  const [filter, setFilter] = useState<Severity | "all">("all");
  const [flash, setFlash] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const runRef = useRef<((demo: boolean) => void) | null>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  const [shot, setShot] = useState(false);
  useEffect(() => {
    // ?demo=1 auto-runs the demo (shareable link); &shot=results hides the hero for README screenshots
    const q = new URLSearchParams(window.location.search);
    if (q.get("shot") === "results") setShot(true);
    if (q.get("demo") === "1") setTimeout(() => runRef.current?.(true), 300);
    const pr = q.get("pr"); // ?pr=<github PR url> prefills and runs a live review
    if (pr) {
      setTab("pr");
      setPrUrl(pr);
      setTimeout(() => runRef.current?.(false), 900);
    }
  }, []);
  useEffect(() => {
    fetch("/api/health").then((r) => r.json()).then(setHealth).catch(() => setHealth({ live: false }));
  }, []);

  const patch = (id: AgentId, p: Partial<AgentState>) => setAgents((s) => ({ ...s, [id]: { ...s[id], ...p } }));

  function handle(e: ReviewEvent) {
    switch (e.type) {
      case "start":
        setMeta({ mode: e.mode, source: e.source, diff: e.diff, skipped: e.skippedFiles });
        setAgents((s) => {
          const n = { ...s };
          for (const a of AGENTS) n[a.id] = { ...n[a.id], model: e.models[a.id] };
          return n;
        });
        break;
      case "agent_start":
        patch(e.agent, { status: "running", model: e.model });
        break;
      case "agent_token":
        setAgents((s) => ({ ...s, [e.agent]: { ...s[e.agent], stream: (s[e.agent].stream + e.text).slice(-30000) } }));
        break;
      case "agent_done":
        patch(e.agent, { status: "done", count: e.findings.length, stats: e.stats, model: e.stats.model, latencyMs: e.stats.latencyMs });
        break;
      case "agent_error":
        patch(e.agent, { status: "error", error: plainMessage(e.message), latencyMs: e.latencyMs });
        break;
      case "notice":
        setNotices((n) => [...n, plainMessage(e.message)]);
        break;
      case "merged":
        setFindings(e.findings);
        setSummary({ raw: e.rawCount, dropped: e.dropped, wall: e.wallMs });
        break;
    }
  }

  const run = useCallback(
    async (demo: boolean) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setRunning(true);
      setError("");
      setNotices([]);
      setFindings(null);
      setSummary(null);
      setFilter("all");
      setAgents(blank());
      setMeta(null);
      if (demo) {
        setTab("diff");
        setDiff(SAMPLE_DIFF);
      }
      setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
      try {
        const res = await fetch("/api/review", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(demo ? { demo: true } : { diff: tab === "diff" ? diff : undefined, prUrl: tab === "pr" ? prUrl : undefined }),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) {
          const j = await res.json().catch(() => ({}));
          throw new Error(plainMessage(j.error ?? `Request failed (${res.status})`));
        }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf("\n")) !== -1) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (line) handle(JSON.parse(line) as ReviewEvent);
          }
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError(plainMessage((e as Error).message));
      } finally {
        setRunning(false);
      }
    },
    [tab, diff, prUrl],
  );

  useEffect(() => {
    runRef.current = run;
  }, [run]);

  const hasInput = tab === "diff" ? diff.trim().length > 0 : prUrl.trim().length > 0;
  const liveReady = health?.live === true;
  const canRunLive = hasInput && liveReady && !running;

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter" && canRunLive) {
        ev.preventDefault();
        run(false);
      }
      if (ev.key === "Escape" && running) abortRef.current?.abort();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canRunLive, running, run]);

  const stats = useMemo(() => AGENTS.map((a) => agents[a.id].stats).filter((s): s is AgentStats => !!s), [agents]);
  const priceNote = useMemo(() => {
    const src = new Set(stats.map((x) => x.priceSource));
    if (src.has("custom")) return "Costs use your custom FIREWORKS_PRICE_IN/OUT.";
    if (src.has("estimate")) return "Some rates are estimates (no published price for that model).";
    return "Costs use Fireworks' published Standard-tier rates (fireworks.ai/pricing, checked 18 Dec 2026).";
  }, [stats]);
  const savings = useMemo(() => (summary && stats.length ? computeSavings(stats, summary.wall) : null), [summary, stats]);
  const costDelta = describeCostDelta(savings?.swarmCost ?? 0, savings?.baselineCost ?? 0);
  const statsById = Object.fromEntries(AGENTS.map((a) => [a.id, agents[a.id].stats])) as Partial<Record<AgentId, AgentStats>>;
  const report: ReportInput | null =
    findings && summary && savings && meta
      ? { source: meta.source, mode: meta.mode, findings, stats: statsById, savings, rawCount: summary.raw, dropped: summary.dropped }
      : null;

  async function copy(text: string, label: string) {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // Fallback for browsers/embeds that block the async clipboard API
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      ta.remove();
    }
    setToast(ok ? `${label} copied` : "Copy blocked by the browser: use Download .md instead");
    setTimeout(() => setToast(""), 2200);
  }
  function download() {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([toMarkdown(report)], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "swarmreview-report.md";
    a.click();
    URL.revokeObjectURL(url);
    setToast("Report downloaded");
    setTimeout(() => setToast(""), 2200);
  }
  function jump(f: MergedFinding) {
    if (f.line === null) return;
    const id = lineId(f.file, f.line);
    const el = document.getElementById(id);
    if (!el) return;
    (document.getElementById("diff-details") as HTMLDetailsElement | null)?.setAttribute("open", "");
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    setFlash(id);
    setTimeout(() => setFlash(null), 1800);
  }

  const shown = findings?.filter((f) => filter === "all" || f.severity === filter) ?? [];
  const count = (s: Severity) => findings?.filter((f) => f.severity === s).length ?? 0;
  const vizStatus = Object.fromEntries(AGENTS.map((a) => [a.id, agents[a.id].status])) as Record<AgentId, VizStatus>;
  const allFailed = !running && meta && AGENTS.every((a) => agents[a.id].status === "error");

  return (
    <main>
      <a className="skip" href="#results">Skip to results</a>
      <header className="hero" hidden={shot}>
        <div className="hero-copy">
          <span className="eyebrow">Built on Fireworks AI · inside Nexus</span>
          <h1>Four AI reviewers. One PR. <span className="grad">Seconds.</span></h1>
          <p className="pitch">
            Security, performance, correctness and test specialists review your diff <b>in parallel</b>. Findings are
            merged, deduped, checked against the diff for false positives, and ranked, each with a fix.
          </p>
          <div className="cta">
            <button className="primary big" onClick={() => run(true)} disabled={running}>
              ▶ Run the 30-second demo
            </button>
            <span className="muted small">No API key needed</span>
          </div>
          <ul className="proof" aria-label="Highlights">
            <li><b>4×</b> parallel agents</li>
            <li><b>Live</b> token streaming</li>
            <li><b>Verified</b> line anchors</li>
            <li><b>Per-agent</b> cost &amp; latency</li>
          </ul>
        </div>
        <SwarmViz status={vizStatus} merged={!!findings} total={findings?.length ?? null} />
      </header>

      <section className="panel input" aria-label="Review your own code" hidden={shot}>
        <div className="tabs" role="tablist" aria-label="Input type">
          <button role="tab" aria-selected={tab === "diff"} className={`tab ${tab === "diff" ? "on" : ""}`} onClick={() => setTab("diff")}>Paste diff</button>
          <button role="tab" aria-selected={tab === "pr"} className={`tab ${tab === "pr" ? "on" : ""}`} onClick={() => setTab("pr")}>GitHub PR URL</button>
          <span className="spacer" />
          <span className={`pill ${liveReady ? "ok" : "warn"}`} title={health?.routing ? AGENTS.map((a) => `${a.name}: ${health.routing?.[a.id] ?? "?"}`).join(" · ") : undefined}>
            {health === null ? "checking…" : liveReady ? "● Live: Fireworks connected" : "○ Demo only: no API key"}
          </span>
        </div>
        {tab === "diff" ? (
          <>
            <label htmlFor="diff" className="sr">Unified diff</label>
            <textarea id="diff" placeholder={"Paste `git diff` output here…\n\ndiff --git a/app.ts b/app.ts\n@@ -1,3 +1,4 @@"} value={diff} onChange={(e) => setDiff(e.target.value)} spellCheck={false} />
          </>
        ) : (
          <>
            <label htmlFor="pr" className="sr">GitHub pull request URL</label>
            <input id="pr" type="text" inputMode="url" placeholder="https://github.com/owner/repo/pull/123" value={prUrl} onChange={(e) => setPrUrl(e.target.value)} />
            <p className="muted small">Public PRs work out of the box. Private PRs need GITHUB_TOKEN on the server.</p>
          </>
        )}
        <div className="row">
          <button className="primary" disabled={!canRunLive} onClick={() => run(false)} aria-keyshortcuts="Control+Enter Meta+Enter">
            {running ? "Reviewing…" : "Run review"}
          </button>
          {running && <button className="ghost" onClick={() => abortRef.current?.abort()}>Stop (Esc)</button>}
          {!liveReady && health !== null && !running && (
            <span className="muted small">Live review needs <code>FIREWORKS_API_KEY</code>. Demo works without it.</span>
          )}
          {liveReady && !running && <span className="muted small">⌘/Ctrl + Enter to run</span>}
        </div>
        {error && <div className="banner err" role="alert">{error}</div>}
      </section>

      <div ref={resultsRef} id="results" tabIndex={-1} />
      <div className="sr" aria-live="polite">
        {running ? "Review running" : findings ? `Review complete: ${findings.length} findings` : ""}
      </div>
      {toast && <div className="toast" role="status">{toast}</div>}

      {notices.map((n, i) => <div key={i} className="banner warn" role="status">{n}</div>)}
      {meta && meta.skipped.length > 0 && (
        <div className="banner info">Skipped {meta.skipped.length} file(s) (lockfiles, minified, binary or over the size cap): {meta.skipped.slice(0, 4).join(", ")}{meta.skipped.length > 4 ? "…" : ""}</div>
      )}

      {meta && (
        <>
          <div className="meta-line">
            <span className={`pill ${meta.mode === "live" ? "ok" : "warn"}`}>{meta.mode === "live" ? "LIVE" : "DEMO"}</span>
            <span>Reviewing <b>{meta.source}</b></span>
          </div>
          <div className="agents">
            {AGENTS.map((a) => {
              const s = agents[a.id];
              return (
                <article key={a.id} className={`panel agent ${s.status}`} aria-label={`${a.name} agent`}>
                  <h3>
                    <span><span className={`dot ${s.status}`} />{a.name}</span>
                    <span className="badge">{s.status === "done" ? `${s.count} found` : s.status}</span>
                  </h3>
                  <div className="model" title="Model routed to this agent">{s.model || "…"}</div>
                  <div className="stream" aria-hidden="true">
                    {s.status === "error" ? (
                      <span className="muted">Agent failed</span>
                    ) : streamTitles(s.stream).length > 0 ? (
                      <ul className="live-titles">
                        {streamTitles(s.stream).map((t, i) => (
                          <li key={i}>{t}</li>
                        ))}
                        {s.status === "running" && <li className="typing">analysing…</li>}
                      </ul>
                    ) : s.status === "done" ? (
                      <span className="muted">No issues found</span>
                    ) : s.status === "running" ? (
                      <span className="typing">{s.stream ? "writing findings…" : "reading the diff…"}</span>
                    ) : (
                      <span className="muted">waiting…</span>
                    )}
                  </div>
                  {s.error && <div className="agent-err" role="alert">{s.error}</div>}
                  <div className="stats">
                    <span>⏱ <b>{secs(s.latencyMs)}</b></span>
                    <span>tok <b>{s.stats ? s.stats.promptTokens + s.stats.completionTokens : "–"}</b></span>
                    <span>cost <b>{s.stats ? usd(s.stats.costUsd) : "–"}</b></span>
                    {s.stats && s.stats.dropped > 0 && <span title="Removed by false-positive guardrails">🛡 <b>{s.stats.dropped}</b> dropped</span>}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {allFailed && (
        <div className="banner err" role="alert">
          Every agent failed, so there is nothing to merge. See the error on each card (usually a wrong key or a model your account can&apos;t use). You can still{" "}
          <button className="link" onClick={() => run(true)}>run the demo</button>.
        </div>
      )}

      {findings && summary && savings && report && (
        <>
          <section className="dash" aria-label="Cost and latency dashboard">
            <div className="tile"><div className="k">Wall time</div><div className="v">{secs(savings.swarmWallMs)}</div><div className="s"><b>{savings.parallelSpeedup.toFixed(1)}×</b> faster than the same calls in sequence ({secs(savings.sequentialMs)})</div></div>
            <div className="tile"><div className="k">Swarm cost{meta?.mode === "demo" ? " (simulated tokens)" : ""}</div><div className="v">{usd(savings.swarmCost)}</div><div className="s"><b>{costDelta.strong}</b> {costDelta.rest} {usd(savings.baselineCost)} on a frontier model*</div></div>
            <div className="tile"><div className="k">Findings</div><div className="v">{findings.length}</div><div className="s">{summary.raw} raw → {findings.length} after dedupe · <b>{summary.dropped}</b> false positives dropped</div></div>
            <div className="tile wide">
              <div className="k">Cost vs single frontier model*</div>
              <div className="bars">
                <span>Swarm</span><i style={{ width: `${Math.max(2, (savings.swarmCost / Math.max(savings.baselineCost, 1e-9)) * 100)}%` }} className="b1" /><em>{usd(savings.swarmCost)}</em>
                <span>Frontier</span><i style={{ width: "100%" }} className="b2" /><em>{usd(savings.baselineCost)}</em>
              </div>
              <div className="k" style={{ marginTop: 10 }}>Latency vs single frontier model*</div>
              <div className="bars">
                <span>Swarm</span><i style={{ width: `${Math.max(2, (savings.swarmWallMs / Math.max(savings.baselineMs, 1)) * 100)}%` }} className="b1" /><em>{secs(savings.swarmWallMs)}</em>
                <span>Frontier</span><i style={{ width: "100%" }} className="b2" /><em>{secs(savings.baselineMs)}</em>
              </div>
            </div>
            <details className="assume">
              <summary>*How the comparison works</summary>
              <p>
                {meta?.mode === "demo" ? "Demo mode: token counts and latencies are simulated (scripted), priced at the real published rates." : "Live mode: latencies and token counts are measured from the API response."} {priceNote} Cached-input discounts are ignored, so real cost can only be lower. The frontier baseline is an <b>assumption</b>, not a measurement: one model at ${BASELINE.priceIn}/M input and ${BASELINE.priceOut}/M output tokens (the published Fireworks rate for Kimi K3, as a frontier-tier stand-in), {BASELINE.tokensPerSec} tok/s,
                running the same four specialist passes one after another. Edit <code>lib/savings.ts</code> to match the model you compare against. The &quot;faster than sequential&quot; figure is measured from this run&apos;s own agent latencies.
              </p>
              <p>
                <b>Routing:</b> reasoning-heavy specialists (security, correctness) use a strong model; pattern-matching ones (performance, tests) use a small fast model. Per-agent models: {AGENTS.map((a) => `${a.name} → ${agents[a.id].model}`).join(" · ")}.
              </p>
            </details>
          </section>

          <section aria-label="Findings">
            <div className="export">
              <h2>{findings.length} findings</h2>
              <span className="spacer" />
              <button className="ghost" onClick={() => copy(toMarkdown(report), "Markdown report")}>Copy Markdown</button>
              <button className="ghost" onClick={download}>Download .md</button>
              <button className="ghost" onClick={() => copy(shareText(report), "Summary")}>Copy share summary</button>
            </div>
            <div className="filters" role="group" aria-label="Filter by severity">
              <button className={`tab ${filter === "all" ? "on" : ""}`} aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All ({findings.length})</button>
              {SEVS.map((s) => (
                <button key={s} className={`tab sevtab ${s} ${filter === s ? "on" : ""}`} aria-pressed={filter === s} onClick={() => setFilter(s)}>{s} ({count(s)})</button>
              ))}
            </div>
            {findings.length === 0 && <div className="panel empty">✅ No issues found by any specialist{summary.dropped ? ` (${summary.dropped} unsupported claims were filtered out)` : ""}. Nice diff.</div>}
            {findings.length > 0 && shown.length === 0 && <div className="panel empty">No {filter} findings.</div>}
            {shown.map((f) => (
              <article key={f.id} className={`finding ${f.severity}`}>
                <div className="fh">
                  <span className={`sev ${f.severity}`}>{f.severity}</span>
                  {f.agents.map((a) => <span key={a} className="tag">{a}</span>)}
                  {f.agents.length > 1 && <span className="tag hl" title="Flagged independently by multiple agents">merged ×{f.agents.length}</span>}
                  {f.verified && <span className="tag ok" title="The evidence snippet was found in the diff at this line">✓ anchored</span>}
                </div>
                <h4>{f.title}</h4>
                {f.line !== null ? (
                  <button className="loc linklike" onClick={() => jump(f)} title="Jump to this line in the diff">{f.file}:{f.line} ↴</button>
                ) : (
                  <span className="loc">{f.file}</span>
                )}
                <p>{f.description}</p>
                {f.evidence && <pre className="evidence"><code>{f.evidence}</code></pre>}
                {f.fix && (
                  <div className="fix">
                    <b>Fix: </b>{f.fix}
                    <button className="mini" onClick={() => copy(f.fix, "Fix")} aria-label={`Copy fix for ${f.title}`}>copy</button>
                  </div>
                )}
              </article>
            ))}
          </section>
        </>
      )}

      {meta && (
        <details id="diff-details" className="panel diffbox" open={!!findings}>
          <summary>Diff {findings ? "with finding markers" : "(streaming review in progress)"}</summary>
          <DiffView diff={meta.diff} findings={findings} flash={flash} />
        </details>
      )}

      {!meta && !running && (
        <section className="how" aria-label="How it works">
          {[
            ["1", "Paste", "a diff or a GitHub PR URL"],
            ["2", "Swarm", "4 specialists stream in parallel on Fireworks"],
            ["3", "Verify", "claims are checked against the diff; hallucinations dropped"],
            ["4", "Ship", "ranked fixes, Markdown export, cost per agent"],
          ].map(([n, t, d]) => (
            <div key={n} className="step"><span>{n}</span><b>{t}</b><p>{d}</p></div>
          ))}
        </section>
      )}
      <footer>SwarmReview · Fireworks Ultra-fast Buildathon · built entirely inside Nexus</footer>
    </main>
  );
}
