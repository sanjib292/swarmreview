const PR_RE = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/;

export function parsePrUrl(url: string) {
  const m = url.trim().match(PR_RE);
  if (!m) return null;
  return { owner: m[1], repo: m[2], number: m[3] };
}

/** Fetch a PR's unified diff from the GitHub API. Host is fixed, so no SSRF surface. */
export async function fetchPrDiff(url: string): Promise<string> {
  const pr = parsePrUrl(url);
  if (!pr) throw new Error("Not a GitHub PR URL. Expected https://github.com/owner/repo/pull/123");
  const headers: Record<string, string> = {
    Accept: "application/vnd.github.v3.diff",
    "User-Agent": "swarmreview",
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(
    `https://api.github.com/repos/${pr.owner}/${pr.repo}/pulls/${pr.number}`,
    { headers, signal: AbortSignal.timeout(15000) },
  );
  if (res.status === 404) throw new Error("PR not found (or private: set GITHUB_TOKEN).");
  if (res.status === 403) throw new Error("GitHub rate limit hit. Set GITHUB_TOKEN or paste the diff.");
  if (!res.ok) throw new Error(`GitHub returned ${res.status}.`);
  return res.text();
}
