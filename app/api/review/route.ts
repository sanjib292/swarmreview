import { AGENTS, systemPrompt, userPrompt } from "@/lib/agents";
import { DEMO, SAMPLE_DIFF } from "@/lib/demo";
import { parseDiff, prepareDiff } from "@/lib/diff";
import { friendlyError, streamChat } from "@/lib/fireworks";
import { fetchPrDiff, parsePrUrl } from "@/lib/github";
import { mergeFindings, tryParseFindings } from "@/lib/merge";
import { agentTimeoutMs, candidatesFor, config, listModels, priceFor, shortModel } from "@/lib/models";
import { verifyFindings } from "@/lib/verify";
import type { AgentId, AgentStats, Finding, ReviewEvent } from "@/lib/types";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

const MAX_DIFF_CHARS = 60_000;
const RATE_LIMIT = 8; // live reviews per IP per window
const WINDOW_MS = 10 * 60_000;
const hits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  const limited = recent.length >= RATE_LIMIT;
  if (!limited) recent.push(now);
  hits.set(ip, recent);
  return limited;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = (message: string, status: number) => Response.json({ error: message }, { status });
const cost = (model: string, pt: number, ct: number) => {
  const p = priceFor(model);
  return { usd: (pt * p.in + ct * p.out) / 1e6, source: p.source };
};

// Illustrative routing shown in demo mode (same routing the live path uses)
const DEMO_MODELS: Record<AgentId, string> = {
  security: "glm-5p3",
  correctness: "glm-5p3",
  performance: "glm-5p3-flash",
  tests: "glm-5p3-flash",
};

export async function POST(req: Request) {
  let body: { diff?: string; prUrl?: string; demo?: boolean };
  try {
    body = await req.json();
  } catch {
    return json("Invalid JSON body.", 400);
  }

  const cfg = config();
  const demo = body.demo === true;
  if (!demo && !cfg.key) {
    return json("Live review is not configured on this server (no FIREWORKS_API_KEY). Use Demo mode, or set the key as an environment variable.", 400);
  }

  let rawDiff = "";
  let source = "";
  if (demo) {
    rawDiff = SAMPLE_DIFF;
    source = "built-in sample (src/api/orders.ts)";
  } else if (body.diff?.trim()) {
    rawDiff = body.diff;
    source = "pasted diff";
  } else if (body.prUrl?.trim()) {
    const pr = parsePrUrl(body.prUrl);
    try {
      rawDiff = await fetchPrDiff(body.prUrl);
    } catch (e) {
      return json(e instanceof Error ? e.message : "Could not fetch PR.", 400);
    }
    source = pr ? `${pr.owner}/${pr.repo}#${pr.number}` : "GitHub PR";
  } else {
    return json("Provide a diff or a GitHub PR URL.", 400);
  }
  if (!/^(diff --git|--- |@@ )/m.test(rawDiff)) {
    return json("That doesn't look like a unified diff. Paste `git diff` output or use a PR URL.", 400);
  }

  const prepared = prepareDiff(rawDiff, MAX_DIFF_CHARS);
  const diff = prepared.diff;
  if (!diff.trim()) {
    return json("Nothing to review: every changed file was lockfile/minified/binary noise.", 400);
  }
  const files = parseDiff(diff);
  if (!demo) {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
    if (rateLimited(ip)) return json("Rate limit reached (8 live reviews / 10 min). Try demo mode or wait.", 429);
  }

  const encoder = new TextEncoder();
  const wallStart = Date.now();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: ReviewEvent) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
        } catch {
          /* client went away */
        }
      };
      const abort = new AbortController();
      req.signal.addEventListener("abort", () => abort.abort());

      let candidates: Record<AgentId, string[]> = {
        security: [DEMO_MODELS.security],
        performance: [DEMO_MODELS.performance],
        correctness: [DEMO_MODELS.correctness],
        tests: [DEMO_MODELS.tests],
      };
      if (!demo) {
        const available = await listModels(cfg);
        candidates = Object.fromEntries(
          AGENTS.map((a) => [a.id, candidatesFor(a.id, available)]),
        ) as Record<AgentId, string[]>;
      }

      send({
        type: "start",
        mode: demo ? "demo" : "live",
        models: Object.fromEntries(
          AGENTS.map((a) => [a.id, shortModel(candidates[a.id][0] ?? "none")]),
        ) as Record<AgentId, string>,
        diffChars: diff.length,
        diff,
        source,
        skippedFiles: prepared.skippedFiles,
        truncated: prepared.truncated,
      });
      if (prepared.truncated) {
        send({ type: "notice", message: `Large diff: reviewed the first files up to ${MAX_DIFF_CHARS / 1000}k characters.` });
      }

      const results: { agent: AgentId; findings: Finding[]; stats: AgentStats }[] = [];
      let dropped = 0;
      let errors = 0;

      const finish = (agent: AgentId, raw: Finding[], base: Omit<AgentStats, "dropped">) => {
        const v = verifyFindings(raw, files);
        dropped += v.dropped;
        const stats: AgentStats = { ...base, dropped: v.dropped };
        results.push({ agent, findings: v.kept, stats });
        send({ type: "agent_done", agent, findings: v.kept, stats });
      };

      const runAgent = async (agentId: AgentId) => {
        const def = AGENTS.find((a) => a.id === agentId)!;
        const t0 = Date.now();
        send({ type: "agent_start", agent: agentId, model: shortModel(candidates[agentId][0] ?? "none") });
        try {
          if (demo) {
            const d = DEMO[agentId];
            const raw = JSON.stringify({ findings: d.findings }, null, 1);
            const chunks = raw.match(/[\s\S]{1,14}/g) ?? [];
            const delay = d.latency / chunks.length;
            for (const c of chunks) {
              if (abort.signal.aborted) return;
              send({ type: "agent_token", agent: agentId, text: c });
              await sleep(delay);
            }
            const model = DEMO_MODELS[agentId];
            finish(agentId, d.findings, {
              model,
              latencyMs: Date.now() - t0,
              promptTokens: d.promptTokens,
              completionTokens: d.completionTokens,
              costUsd: cost(model, d.promptTokens, d.completionTokens).usd,
              priceSource: cost(model, d.promptTokens, d.completionTokens).source,
            });
            return;
          }
          if (candidates[agentId].length === 0) throw new Error("No usable chat model found for this API key.");
          const r = await streamChat({
            cfg,
            models: candidates[agentId],
            system: systemPrompt(def),
            user: userPrompt(diff),
            signal: abort.signal,
                        timeoutMs: agentTimeoutMs(diff.length),
            onModel: (m) => send({ type: "agent_start", agent: agentId, model: shortModel(m) }),
            onToken: (text) => send({ type: "agent_token", agent: agentId, text }),
          });
          const parsed = tryParseFindings(r.text);
          if (parsed === null) throw new Error(`${shortModel(r.model)} returned output that was not valid findings JSON.`);
          finish(agentId, parsed, {
            model: shortModel(r.model),
            latencyMs: Date.now() - t0,
            promptTokens: r.promptTokens,
            completionTokens: r.completionTokens,
            costUsd: cost(r.model, r.promptTokens, r.completionTokens).usd,
            priceSource: cost(r.model, r.promptTokens, r.completionTokens).source,
          });
        } catch (e) {
          errors++;
          send({ type: "agent_error", agent: agentId, message: friendlyError(e), latencyMs: Date.now() - t0 });
        }
      };

      await Promise.all(AGENTS.map((a) => runAgent(a.id)));
      if (errors === AGENTS.length) {
        send({ type: "notice", message: "All agents failed. Check the error on each card, or switch to Demo mode." });
      }

      const order = AGENTS.map((a) => a.id);
      results.sort((a, b) => order.indexOf(a.agent) - order.indexOf(b.agent));
      const merged = mergeFindings(results);
      send({
        type: "merged",
        findings: merged,
        rawCount: results.reduce((n, r) => n + r.findings.length, 0),
        dropped,
        totalCostUsd: results.reduce((n, r) => n + r.stats.costUsd, 0),
        wallMs: Date.now() - wallStart,
      });
      controller.close();
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
