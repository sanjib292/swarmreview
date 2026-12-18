import type { AgentStats } from "./types";

/**
 * Comparison baseline: ONE frontier model doing the same four specialist passes one after another.
 * These are labelled assumptions, shown in the UI, not measurements.
 */
export const BASELINE = {
  name: "single frontier model, 4 sequential passes",
  priceIn: 3.0, // USD / 1M input tokens (= published Fireworks rate for Kimi K3, a frontier-tier stand-in)
  priceOut: 15.0, // USD / 1M output tokens
  tokensPerSec: 60, // decode speed
  firstTokenSec: 1.0,
};

export interface Savings {
  swarmCost: number;
  baselineCost: number;
  costSavedPct: number;
  swarmWallMs: number;
  /** Sum of the agents' own latencies = what sequential execution of the SAME calls would take (measured). */
  sequentialMs: number;
  parallelSpeedup: number;
  baselineMs: number;
  speedVsBaseline: number;
}

export function computeSavings(stats: AgentStats[], wallMs: number): Savings {
  const swarmCost = stats.reduce((n, s) => n + s.costUsd, 0);
  const baselineCost = stats.reduce(
    (n, s) => n + (s.promptTokens * BASELINE.priceIn + s.completionTokens * BASELINE.priceOut) / 1e6,
    0,
  );
  const baselineMs = stats.reduce(
    (n, s) => n + (BASELINE.firstTokenSec + s.completionTokens / BASELINE.tokensPerSec) * 1000,
    0,
  );
  const sequentialMs = stats.reduce((n, s) => n + s.latencyMs, 0);
  return {
    swarmCost,
    baselineCost,
    costSavedPct: baselineCost > 0 ? Math.max(0, (1 - swarmCost / baselineCost) * 100) : 0,
    swarmWallMs: wallMs,
    sequentialMs,
    parallelSpeedup: wallMs > 0 ? sequentialMs / wallMs : 1,
    baselineMs,
    speedVsBaseline: wallMs > 0 ? baselineMs / wallMs : 1,
  };
}

export interface CostDelta {
  /** Bold part, e.g. "76%" or "2.3×" */
  strong: string;
  /** Rest of the phrase, e.g. "cheaper than" */
  rest: string;
  /** Signed saving in percent (positive = swarm is cheaper); NaN when there is no baseline */
  savedPct: number;
}

/** Honest, never-negative-sounding phrasing of swarm cost vs the frontier baseline. */
export function describeCostDelta(swarm: number, baseline: number): CostDelta {
  if (!(baseline > 0) || !Number.isFinite(swarm) || swarm < 0) return { strong: "n/a", rest: "vs", savedPct: NaN };
  const r = swarm / baseline;
  const savedPct = (1 - r) * 100;
  if (r <= 0.98) return { strong: `${Math.round(savedPct)}%`, rest: "cheaper than", savedPct };
  if (r < 1.02) return { strong: "about the same", rest: "cost as", savedPct };
  return { strong: `${r.toFixed(1)}×`, rest: "more expensive than", savedPct };
}
