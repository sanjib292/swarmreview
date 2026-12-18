export type Severity = "critical" | "high" | "medium" | "low";
export type AgentId = "security" | "performance" | "correctness" | "tests";

export interface Finding {
  title: string;
  severity: Severity;
  file: string;
  line: number | null;
  description: string;
  fix: string;
  /** Verbatim code snippet from the diff that proves the issue. Used to anchor the line. */
  evidence?: string;
  /** Model's self-reported confidence 0..1 */
  confidence?: number;
  /** True when the evidence was found in the diff, so file:line is trustworthy. */
  verified?: boolean;
}

export interface MergedFinding extends Finding {
  id: string;
  agents: AgentId[];
}

export interface AgentStats {
  model: string;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  /** Whether the per-token price used is a published Fireworks rate, a guess, or user-supplied */
  priceSource: "published" | "estimate" | "custom";
  /** Findings removed by guardrails (hallucinated file, low confidence, empty) */
  dropped: number;
}

export interface DiffMeta {
  diff: string;
  source: string;
  skippedFiles: string[];
  truncated: boolean;
}

export type ReviewEvent =
  | ({
      type: "start";
      mode: "live" | "demo";
      models: Record<AgentId, string>;
      diffChars: number;
    } & DiffMeta)
  | { type: "agent_start"; agent: AgentId; model: string }
  | { type: "agent_token"; agent: AgentId; text: string }
  | { type: "agent_done"; agent: AgentId; findings: Finding[]; stats: AgentStats }
  | { type: "agent_error"; agent: AgentId; message: string; latencyMs: number }
  | {
      type: "merged";
      findings: MergedFinding[];
      rawCount: number;
      dropped: number;
      totalCostUsd: number;
      wallMs: number;
    }
  | { type: "notice"; message: string };
