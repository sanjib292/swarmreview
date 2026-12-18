# 🐝 SwarmReview

**Four AI reviewers. One PR. Seconds.** Security, performance, correctness and test specialists review a diff *in parallel* on Fireworks AI. Findings are merged, deduped, checked against the diff for false positives, and ranked with fix suggestions, streamed live with cost and latency per agent.

> Fireworks Ultra-fast Buildathon · solo Indie entry · built entirely inside Fireworks Nexus.
> **Live demo:** https://swarmreview.vercel.app · auto-run: https://swarmreview.vercel.app/?demo=1

![SwarmReview landing page with swarm visualisation](docs/screenshot-hero.png)
![Ranked findings, dashboard and per-agent cards (demo data)](docs/screenshot-results.png)

## Quick start
```bash
npm install
export FIREWORKS_API_KEY=...      # or put it in .env.local (see .env.example)
npm run dev                       # http://localhost:3000
```
- **Demo mode** (big button, or `/?demo=1`) needs no key. It replays a scripted review of a built-in vulnerable sample and is labelled DEMO everywhere; token counts and latencies in demo are simulated.
- **Live mode:** with a key the header pill turns green ("Live: Fireworks connected"). Paste a diff or a public GitHub PR URL.
- `GET /api/health?probe=1` shows which models your key can actually call (1-token test calls). It never returns the key.
- No key but want to exercise the live code path? `npm run mock`, then `FIREWORKS_API_KEY=mock FIREWORKS_BASE_URL=http://localhost:4010/inference/v1 npm run dev`.
- `npm test` (17 tests) · `npm run build`

## What is verified (18 Dec 2026, real Fireworks account)
| Check | Result |
|---|---|
| Live review of public PRs `sindresorhus/slugify#73`, `#82` via PR URL | ✅ 4 agents, 5.6–7.7s wall, findings anchored to real diff lines |
| Live review via pasted diff (SQL injection + N+1 sample) | ✅ 7 findings incl. 1 critical, ~4.8s wall |
| Demo mode | ✅ 16 raw → 15 after dedupe, 2 hallucinations dropped by guardrails |
| Bad key / bad URL / non-diff input | ✅ clear error messages, no crashes |
| Model failover | ✅ max 2 attempts per agent (slow / unavailable / reasoning-exhausted model → next) |

**Latency is model-dependent.** Typical wall time is 4–10s. On subtle logic diffs (e.g. a regex change) the reasoning-capable GLM models sometimes think longer (we measured up to ~16s, and a timed-out attempt can add a retry). The correctness agent is also non-deterministic on such diffs: the same diff produced 0 or 1 findings across runs. Don't expect identical output run to run.

## Models, routing and pricing
Models are discovered per key (`GET /models`) and routed by task:

| Agents | Model | Published rate (USD / 1M tokens, in / out) |
|---|---|---|
| Security, Correctness | `glm-5p3` | $1.40 / $4.40 |
| Performance, Tests | `glm-5p3-flash` | $0.15 / $0.50 |

Rates are Fireworks' **published Standard-tier prices** from fireworks.ai/pricing (checked 18 Dec 2026). Cached-input discounts are ignored, so real cost can only be lower. Models without a published entry in `lib/models.ts` are priced with labelled **estimates**, and the dashboard says which kind it used. Override with `FIREWORKS_PRICE_IN/OUT`.

We benchmarked the catalogue on a real account: `glm-5p3`/`glm-5p3-flash` were fastest; `kimi-k3`, `minimax-m4`, `qwen4-max` and `nemotron-lightning` burned many hidden reasoning tokens (10–60s) and `gpt-oss-120b` was listed but returned 404. Pin models with `FIREWORKS_MODEL` or `FIREWORKS_MODEL_<AGENT>`.

**"vs single frontier model" is an assumption, not a measurement.** The baseline is one model at $3.00 in / $15.00 out per 1M tokens (the published Fireworks rate for Kimi K3, as a frontier-tier stand-in), 60 tok/s, running the four passes one after another. Edit `lib/savings.ts` to compare against something else. "Faster than the same calls in sequence" *is* measured from the run's own agent latencies.

## Features
| | |
|---|---|
| Input | Paste a unified diff or a GitHub PR URL (fixed host `api.github.com`, optional `GITHUB_TOKEN`) |
| Swarm | 4 specialists in parallel, tokens streamed into per-agent cards, animated swarm visualisation |
| Guardrails | Drops findings on files not in the diff, below 0.4 confidence, or whose `evidence` quote is not in the diff; anchors line numbers by matching the quote; lockfiles/minified/binary skipped; cuts on file boundaries |
| Merge | Same file + nearby line + similar text ⇒ one finding, worst severity kept, "merged ×N" badge, ranked by severity then agent agreement |
| Diff view | Highlighted diff with real line numbers and severity pins; click `file:line` to jump |
| Dashboard | Wall time, parallel speedup (measured), cost per agent, cost/latency vs frontier baseline (labelled assumption) |
| Export | Copy Markdown, download `.md`, copy a one-line share summary |
| Quality | ⌘/Ctrl+Enter to run, Esc to stop, ARIA live region, focus styles, reduced motion, responsive to phone width |
| Safety | 60k-char diff cap, 8 live reviews / 10 min / IP (in-memory), `max_tokens` 2500, key stays server-side |

## Architecture
```mermaid
flowchart LR
  UI[Next.js UI<br/>paste diff / PR URL] -->|POST /api/review| R[Route handler]
  R --> P[prepareDiff<br/>drop noise, cap size]
  P --> A1[Security]
  P --> A2[Correctness]
  P --> A3[Performance]
  P --> A4[Tests]
  A1 & A2 -->|glm-5p3| FW[(Fireworks<br/>chat completions, SSE)]
  A3 & A4 -->|glm-5p3-flash| FW
  A1 & A2 & A3 & A4 --> V[verifyFindings<br/>guardrails + line anchoring]
  V --> M[mergeFindings<br/>dedupe + rank]
  M -->|NDJSON: tokens, stats, merged| UI
```
`app/api/review/route.ts` orchestration + streaming · `lib/models.ts` discovery, routing, pricing · `lib/fireworks.ts` SSE client + failover · `lib/verify.ts` · `lib/merge.ts` · `lib/diff.ts` · `lib/savings.ts` · `lib/report.ts` · `components/` · `scripts/` (mock Fireworks server, screenshot tool).

**Nexus:** the whole app was written inside Fireworks Nexus (Claude Code connected to Nexus). At runtime the same principle applies: a right-sized model per task, with `FIREWORKS_BASE_URL` making the endpoint swappable.

## Honest limitations
- Reviews see only the diff, not the repo. Dedupe is heuristic (word overlap), not semantic.
- Rate limiting is in-memory (resets on restart, not shared across serverless instances). Put the key behind your own limits before sharing a public deployment.
- Demo mode is scripted, not a model run.
- Some findings from LLMs are wrong. Guardrails remove fabricated files/quotes, not plausible-but-incorrect reasoning.

## Deploy (Vercel)
Import the repo at vercel.com/new (framework auto-detected), then add `FIREWORKS_API_KEY` under Settings → Environment Variables and redeploy. Without the key the site runs in demo mode only. Optional: `GITHUB_TOKEN`. Vercel Hobby is non-commercial, which is fine for a buildathon.

See [SUBMISSION.md](SUBMISSION.md) for the title, description, demo script and checklist.
