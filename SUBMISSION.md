# SwarmReview: submission pack

**Title:** SwarmReview

**Tagline:** Four AI reviewers. One PR. Seconds.

**One-liner:** Specialist agents review your pull request in parallel on Fireworks, then merge, verify and rank their findings with fixes, streamed live with cost and latency per agent.

## Description (paste into the form)
SwarmReview is a multi-agent code review tool. Paste a diff or a public GitHub PR URL and four specialists (security, performance, correctness, tests) review it in parallel on Fireworks AI, each routed to a right-sized model (`glm-5p3` for security and correctness, `glm-5p3-flash` for performance and tests). Their output streams into live cards showing model, latency, tokens and cost per agent.

Raw LLM findings are not trusted: a guardrail layer drops findings about files that aren't in the diff, low-confidence ones, and ones whose quoted evidence isn't in the diff, then anchors each finding to its real line. Duplicates found by several agents are merged, worst severity kept, and everything is ranked with a concrete fix. A dashboard shows wall time, measured speedup over running the same calls sequentially, and cost against a clearly-labelled single-frontier-model baseline. Results export as Markdown. A no-key demo mode makes it instantly tryable.

Verified live on a real Fireworks account on public PRs: 4 agents, typically 4–10s wall, ~$0.002–0.005 per review at Fireworks' published rates. Built entirely inside Fireworks Nexus.

## Links to fill in
- Repo: https://github.com/sanjib292/swarmreview (public)
- Live demo: https://swarmreview.vercel.app (demo mode works now; live mode needs `FIREWORKS_API_KEY` set in Vercel). Auto-running demo link: https://swarmreview.vercel.app/?demo=1
- Video: https://youtu.be/Q13Bo4KPL1U

## Architecture (one paragraph for the form)
Next.js App Router. `POST /api/review` prepares the diff (drops lockfiles/binaries, caps size), fans out four agents in parallel to the Fireworks OpenAI-compatible streaming endpoint, forwards tokens to the browser as NDJSON, verifies and merges findings, and emits per-agent stats. Models are discovered per API key and routed by task, with bounded failover. Diagram in README.

## Demo video script (human voice, target 2:30, hard cap 3:00)
| Time | Show | Say (in your own words) |
|---|---|---|
| 0:00–0:15 | Landing page | "Review is slow and one reviewer misses things. SwarmReview runs four specialists at once on Fireworks." |
| 0:15–0:45 | Click *Run the 30-second demo* (or open `/?demo=1`) | Four cards stream; point at model names: "bigger model for security and correctness, small fast one for performance and tests." |
| 0:45–1:25 | Results | Critical findings, "merged ×2", "anchored". Click a `file:line` and show the diff jump. "16 raw, 15 after dedupe, 2 hallucinations dropped by the guardrail." |
| 1:25–2:00 | **Live**: GitHub PR URL tab, paste a public PR, Run | Pill is green. "This is real Fireworks, live." Show wall time and cost per agent. |
| 2:00–2:20 | Dashboard | "Measured: Nx faster than running these calls one after another. The frontier comparison is an assumption and labelled as such." |
| 2:20–2:40 | Copy Markdown / share summary | "One click to paste this into the PR." |
| 2:40–2:55 | Close | "Built on Fireworks, entirely inside Nexus." |

Tips: record at 1280×800, have the live PR URL pre-pasted, rehearse once (live latency varies 4–16s; if a run is slow, talk through the cards while it streams). Use your own voice: AI voiceover is ineligible.

## Checklist for submitting on 20 Dec (deadline 21 Dec 10:29 IST)
- [ ] Repo public, README renders, screenshots visible, no `.env*` committed
- [ ] Vercel site loads; `FIREWORKS_API_KEY` set in Vercel env (never in the repo); live review works on the deployed URL, or demo-only noted
- [ ] `/?demo=1` works on the deployed URL
- [x] Video recorded, under 3:00, uploaded: https://youtu.be/Q13Bo4KPL1U
- [x] Nexus screenshots captured (Analytics → Usage, then Savings)
- [ ] Fill the form with title, tagline, description, repo, demo URL, video, Nexus screenshots and note (form opens tonight)
- [ ] Confirm all coding was done inside Nexus (nothing external)
- [ ] Submit on the 20th, leave the 21st as buffer
- [ ] Nexus Pro is free through 25 Dec: **cancel before 26 Dec** ($8 charge)
- [ ] After judging: rotate the Fireworks key if it was ever shared or deployed publicly
