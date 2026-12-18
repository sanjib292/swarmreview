import type { Config } from "./models";
import { plainMessage } from "./preview";

export interface StreamResult {
  text: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
}

export class FireworksError extends Error {
  constructor(
    message: string,
    public status: number,
    public retry = false,
  ) {
    super(message);
  }
  /** Worth trying the next candidate model */
  get modelProblem() {
    return this.retry || this.status === 404 || (this.status === 400 && /model/i.test(this.message));
  }
}

export function friendlyError(e: unknown): string {
  if (e instanceof FireworksError) {
    if (e.status === 401 || e.status === 403) return "Fireworks rejected the API key (401/403). Check FIREWORKS_API_KEY.";
    if (e.status === 404) return "Model not available on this Fireworks account. Set FIREWORKS_MODEL to one you can use.";
    if (e.status === 429) return "Fireworks rate limit hit (429). Wait a moment and retry.";
    if (e.status >= 500) return `Fireworks had a server error (${e.status}). Retry shortly.`;
  }
  if (e instanceof Error && e.name === "TimeoutError") return "Fireworks timed out.";
  return plainMessage(e instanceof Error ? e.message : "Agent failed");
}

async function streamOne(opts: {
  cfg: Config;
  model: string;
  system: string;
  user: string;
  onToken: (t: string) => void;
  signal?: AbortSignal;
  timeoutMs: number;
  jsonMode: boolean;
}): Promise<StreamResult> {
  const res = await fetch(`${opts.cfg.base}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${opts.cfg.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: opts.model,
      stream: true,
      stream_options: { include_usage: true },
      temperature: 0.1,
      max_tokens: 2500,
      ...(opts.jsonMode ? { response_format: { type: "json_object" } } : {}),
      messages: [
        { role: "system", content: opts.system },
        { role: "user", content: opts.user },
      ],
    }),
    signal: opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(opts.timeoutMs)]) : AbortSignal.timeout(opts.timeoutMs),
  });
  if (!res.ok || !res.body) {
    const body = await res.text().catch(() => "");
    throw new FireworksError(plainMessage(`Fireworks ${res.status}: ${body.slice(0, 400)}`), res.status);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let text = "";
  let promptTokens = 0;
  let completionTokens = 0;
  let finish = "";
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch (e) {
      if (e instanceof Error && e.name === "TimeoutError") {
        throw new FireworksError(`${opts.model} was too slow (>${Math.round(opts.timeoutMs / 1000)}s).`, 408, true);
      }
      throw e;
    }
    const { done, value } = chunk;
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      try {
        const j = JSON.parse(data);
        const delta: string | undefined = j.choices?.[0]?.delta?.content; // reasoning_content is ignored
        if (delta) {
          text += delta;
          opts.onToken(delta);
        }
        if (j.choices?.[0]?.finish_reason) finish = j.choices[0].finish_reason;
        if (j.usage) {
          promptTokens = j.usage.prompt_tokens ?? promptTokens;
          completionTokens = j.usage.completion_tokens ?? completionTokens;
        }
      } catch {
        /* ignore partial/keepalive lines */
      }
    }
  }
  if (!text.trim() && finish === "length") {
    throw new FireworksError(`${opts.model} used its whole token budget on hidden reasoning and returned no answer.`, 422, true);
  }
  if (!completionTokens) completionTokens = Math.ceil(text.length / 4);
  if (!promptTokens) promptTokens = Math.ceil((opts.system.length + opts.user.length) / 4);
  return { text, model: opts.model, promptTokens, completionTokens };
}

/**
 * Stream a completion. Failover rules (to bound worst-case latency and cost):
 * - at most `maxAttempts` models are tried
 * - JSON mode is requested first; if the model rejects response_format we retry the same model without it
 * - only model-availability, slow-model and empty-reasoning errors move on to the next model
 */
export async function streamChat(opts: {
  cfg: Config;
  models: string[];
  system: string;
  user: string;
  onToken: (t: string) => void;
  onModel?: (m: string) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxAttempts?: number;
}): Promise<StreamResult> {
  let last: unknown = new FireworksError("No usable model found for this key.", 404);
  for (const model of opts.models.slice(0, opts.maxAttempts ?? 2)) {
    opts.onModel?.(model);
    const base = { ...opts, model, timeoutMs: opts.timeoutMs ?? 90_000 };
    try {
      try {
        return await streamOne({ ...base, jsonMode: true });
      } catch (e) {
        if (e instanceof FireworksError && e.status === 400 && /response_format|json/i.test(e.message)) {
          return await streamOne({ ...base, jsonMode: false });
        }
        throw e;
      }
    } catch (e) {
      last = e;
      if (!(e instanceof FireworksError && e.modelProblem)) throw e;
    }
  }
  throw last;
}
