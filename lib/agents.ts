import type { AgentId } from "./types";

export interface AgentDef {
  id: AgentId;
  name: string;
  focus: string;
}

export const AGENTS: AgentDef[] = [
  {
    id: "security",
    name: "Security",
    focus:
      "injection (SQL/command/XSS), authn/authz gaps, secrets in code, unsafe deserialization, SSRF, path traversal, weak crypto, missing input validation, webhook signature checks.",
  },
  {
    id: "performance",
    name: "Performance",
    focus:
      "N+1 queries, missing indexes or pagination, unbounded loops/memory, blocking I/O in hot paths, repeated work that should be cached, needless re-renders, large payloads.",
  },
  {
    id: "correctness",
    name: "Correctness",
    focus:
      "logic bugs, off-by-one errors, null/undefined handling, race conditions, wrong error handling, unawaited promises, broken edge cases, API contract violations.",
  },
  {
    id: "tests",
    name: "Tests",
    focus:
      "missing or weak test coverage for changed behavior, untested edge cases and error paths, brittle or flaky tests, assertions that prove nothing.",
  },
];

export function systemPrompt(agent: AgentDef): string {
  return `You are the ${agent.name} specialist on a code review team. Review ONLY the unified diff you are given, and ONLY for: ${agent.focus}
Ignore style nits and issues outside your specialty; other reviewers cover them.
Rules:
- Report only real, evidenced issues visible in the diff. If there are none, return an empty list.
- "file" must be a path that appears in the diff. "line" is the line number in the NEW file if you can tell, else null.
- "evidence" is ONE line copied verbatim from the diff that proves the issue (without the leading +/-). Never invent code.
- "confidence" is 0 to 1. Only report issues with confidence of at least 0.5.
- "fix" is a concrete suggestion, with a short code snippet when useful.
- severity is one of: critical, high, medium, low.
Respond with ONLY a JSON object, no markdown fences, no prose:
{"findings":[{"title":"short title","severity":"high","file":"path","line":12,"evidence":"exact code line from diff","confidence":0.9,"description":"what is wrong and why it matters","fix":"how to fix it"}]}`;
}

export function userPrompt(diff: string): string {
  return `Review this diff:\n\n${diff}`;
}
