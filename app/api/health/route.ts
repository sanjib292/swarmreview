import { AGENTS } from "@/lib/agents";
import { candidatesFor, config, listModels, probeModel, shortModel } from "@/lib/models";

export const dynamic = "force-dynamic";

/**
 * Tells the UI whether live mode is usable and which models each agent will use. Never returns the key.
 * ?models=1 lists model ids; ?probe=1 additionally test-calls candidate models (1 token each).
 */
export async function GET(req: Request) {
  const cfg = config();
  if (!cfg.key) return Response.json({ live: false, reason: "no-key" });
  const url = new URL(req.url);
  const available = await listModels(cfg);
  const routing = Object.fromEntries(
    AGENTS.map((a) => [a.id, shortModel(candidatesFor(a.id, available)[0] ?? "")]),
  );
  const out: Record<string, unknown> = {
    live: Object.values(routing).some(Boolean),
    listed: available ? available.length : null,
    routing,
  };
  if (url.searchParams.get("models")) out.models = (available ?? []).map(shortModel);
  if (url.searchParams.get("probe")) {
    const custom = url.searchParams.get("ids")?.split(",").filter(Boolean);
    const ids = custom ?? [...new Set(AGENTS.flatMap((a) => candidatesFor(a.id, available)))];
    out.probe = await Promise.all(ids.map(async (id) => ({ model: shortModel(id), ...(await probeModel(cfg, id)) })));
  }
  return Response.json(out);
}
