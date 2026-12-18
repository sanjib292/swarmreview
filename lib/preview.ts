/** Pull finding titles out of a (possibly partial) streamed JSON answer, so the UI never shows raw JSON. */
export function streamTitles(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/"title"\s*:\s*"((?:[^"\\]|\\.)*)"/g)) {
    out.push(m[1].replace(/\\"/g, '"').replace(/\\n/g, " "));
  }
  return out;
}
