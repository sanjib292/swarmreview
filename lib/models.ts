import type { AgentId } from "./types";

export const DEFAULT_BASE = "https://api.fireworks.ai/inference/v1";
const PREFIX = "accounts/fireworks/models/";

/**
 * Exact model names, best first. Benchmarked live (18 Dec): glm-5p3 / glm-5p3-flash are the fastest here (3-8s typical).
 * kimi-k3, minimax-m4, qwen4-max and nemotron burn many hidden reasoning tokens and took 10-60s on tricky diffs, so they are not preferred.
 */
/** Exact model names, best first (matched as the full id or after the last "/"). Newer catalog first, legacy ids last. */
const STRONG = ["glm-5p3", "glm-5p3-flash", "deepseek-v4p1-flash", "qwen4-max", "llama-v3p3-70b-instruct", "deepseek-v3", "qwen3-235b-a22b-instruct-2507"];
const FAST = ["glm-5p3-flash", "glm-5p3", "deepseek-v4p1-flash", "llama-v3p1-8b-instruct", "qwen3-30b-a3b-instruct-2507"];

/** Variants we never auto-pick: routers, spot/flex capacity, embeddings, rerankers. */
const SKIP = /routers\/|-spot|-flex|-ultrafast|-us\b|embed|rerank|^auto$|firerouter/i;

/** Routing: deep-reasoning specialists get the strong model, pattern-matching ones get the fast cheap model. */
export const ROUTE: Record<AgentId, "strong" | "fast"> = {
  security: "strong",
  correctness: "strong",
  performance: "fast",
  tests: "fast",
};

export const PRICING_SOURCE = "fireworks.ai/pricing, Standard tier, checked 18 Dec 2026";

/** Published Standard-tier rates, USD per 1M tokens (cached-input discounts ignored, so costs are conservative). */
const PUBLISHED: Record<string, [number, number]> = {
  "glm-5p3": [1.4, 4.4],
  "glm-5p3-flash": [0.15, 0.5],
  "kimi-k3": [3.0, 15.0],
  "nemotron-lightning-3p5-30b-a3b": [0.05, 0.2],
  "gpt-oss-120b": [0.15, 0.6],
};

/** Fallback guesses for models without a published rate above. Shown as "estimated" in the UI. */
const ESTIMATES: [string, number, number][] = [
  ["flash", 0.3, 1.2],
  ["8b", 0.2, 0.2],
  ["3b", 0.1, 0.1],
  ["20b", 0.07, 0.3],
  ["30b", 0.15, 0.6],
  ["235b", 0.22, 0.88],
  ["70b", 0.9, 0.9],
];

export type PriceSource = "published" | "estimate" | "custom";

export function priceFor(model: string): { in: number; out: number; source: PriceSource } {
  const envIn = process.env.FIREWORKS_PRICE_IN;
  const envOut = process.env.FIREWORKS_PRICE_OUT;
  if (envIn && envOut) return { in: Number(envIn), out: Number(envOut), source: "custom" };
  const name = model.split("/").pop()!.toLowerCase();
  const pub = PUBLISHED[name];
  if (pub) return { in: pub[0], out: pub[1], source: "published" };
  const hit = ESTIMATES.find(([k]) => name.includes(k));
  return hit ? { in: hit[1], out: hit[2], source: "estimate" } : { in: 0.9, out: 0.9, source: "estimate" };
}

export const shortModel = (m: string) => m.replace(PREFIX, "");

export interface Config {
  key: string;
  base: string;
}

export function config(): Config {
  return {
    key: process.env.FIREWORKS_API_KEY ?? "",
    base: (process.env.FIREWORKS_BASE_URL || DEFAULT_BASE).replace(/\/$/, ""),
  };
}

let cache: { at: number; ids: string[] | null } | null = null;

/** List models this key can call. Returns null if the listing is unavailable (we then trust defaults). */
export async function listModels(cfg: Config): Promise<string[] | null> {
  if (cache && Date.now() - cache.at < 5 * 60_000) return cache.ids;
  let ids: string[] | null = null;
  try {
    const res = await fetch(`${cfg.base}/models`, {
      headers: { Authorization: `Bearer ${cfg.key}` },
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const j = (await res.json()) as { data?: { id: string }[] };
      ids = (j.data ?? []).map((m) => m.id).filter(Boolean);
      if (ids.length === 0) ids = null;
    }
  } catch {
    ids = null;
  }
  cache = { at: Date.now(), ids };
  return ids;
}

export function clearModelCache() {
  cache = null;
}

function pick(prefs: string[], available: string[] | null): string[] {
  // No listing available: try the first two legacy-safe defaults and let failover sort it out.
  if (!available) return prefs.slice(0, 2).map((p) => PREFIX + p);
  const usable = available.filter((id) => !SKIP.test(id));
  const out: string[] = [];
  for (const p of prefs) {
    const hit = usable.find((id) => id === p || id.endsWith("/" + p));
    if (hit && !out.includes(hit)) out.push(hit);
  }
  return out;
}

/** Ordered model candidates for an agent: explicit env override first, then routed picks, then fallbacks. */
export function candidatesFor(agent: AgentId, available: string[] | null): string[] {
  const own = process.env[`FIREWORKS_MODEL_${agent.toUpperCase()}`];
  const all = process.env.FIREWORKS_MODEL;
  const routed = ROUTE[agent] === "fast" ? [...pick(FAST, available), ...pick(STRONG, available)] : pick(STRONG, available);
  const list = [own, all, ...routed].filter((x): x is string => !!x);
  const uniq = [...new Set(list)];
  if (uniq.length === 0 && available?.length) {
    // Nothing matched our preferences: use whatever the account exposes.
    const chat = available.find((id) => !SKIP.test(id) && !/whisper|flux|stable/i.test(id));
    if (chat) uniq.push(chat);
  }
  return uniq;
}

/** Test-call a model with 1 token to see if this key can really use it. */
export async function probeModel(cfg: Config, model: string): Promise<{ ok: boolean; status: number }> {
  try {
    const res = await fetch(`${cfg.base}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: "hi" }] }),
      signal: AbortSignal.timeout(15000),
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** Per-attempt timeout: 25s base + 1s per 2k chars of diff (integer ms, capped), so big diffs aren't failed over unfairly. */
export function agentTimeoutMs(diffChars: number): number {
  return Math.min(80_000, 25_000 + Math.round(diffChars / 2));
}
