/** Pull finding titles out of a (possibly partial) streamed JSON answer, so the UI never shows raw JSON. */
export function streamTitles(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/"title"\s*:\s*"((?:[^"\\]|\\.)*)"/g)) {
    out.push(m[1].replace(/\\"/g, '"').replace(/\\n/g, " "));
  }
  return out;
}

/**
 * Make any error/notice string safe to show: never expose raw JSON bodies from an API.
 * Keeps the human "message" field when there is one.
 */
export function plainMessage(raw: string): string {
  const s = String(raw ?? "").trim();
  if (!/[{}]/.test(s) || !s.includes('"')) return s.slice(0, 240);
  const m = s.match(/"message"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  const prefix = s.slice(0, s.indexOf("{")).replace(/[:\s]+$/, "");
  const detail = m ? m[1].replace(/\\"/g, '"').slice(0, 160) : "";
  return [prefix || "The model API returned an error", detail].filter(Boolean).join(": ").slice(0, 240);
}
