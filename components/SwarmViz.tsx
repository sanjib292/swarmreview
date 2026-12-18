import type { AgentId } from "@/lib/types";

export type VizStatus = "idle" | "running" | "done" | "error";

const NODES: { id: AgentId; label: string; x: number; y: number; icon: string }[] = [
  { id: "security", label: "Security", x: 56, y: 58, icon: "🛡" },
  { id: "performance", label: "Performance", x: 304, y: 58, icon: "⚡" },
  { id: "correctness", label: "Correctness", x: 56, y: 242, icon: "🎯" },
  { id: "tests", label: "Tests", x: 304, y: 242, icon: "🧪" },
];

export function SwarmViz({
  status,
  merged,
  total,
}: {
  status: Record<AgentId, VizStatus>;
  merged: boolean;
  total: number | null;
}) {
  const anyRunning = Object.values(status).some((s) => s === "running");
  return (
    <svg
      className="viz"
      viewBox="0 0 360 300"
      role="img"
      aria-label={
        merged
          ? `Swarm finished: ${total} merged findings`
          : anyRunning
            ? "Four review agents are analysing the diff in parallel"
            : "Four specialist review agents ready around the diff"
      }
    >
      <defs>
        <radialGradient id="core" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#a78bfa" stopOpacity=".9" />
          <stop offset="100%" stopColor="#7c5cff" stopOpacity=".15" />
        </radialGradient>
      </defs>
      {NODES.map((n) => {
        const s = status[n.id];
        return (
          <line
            key={`l-${n.id}`}
            className={`vline ${s}`}
            x1={n.x}
            y1={n.y}
            x2={180}
            y2={150}
          />
        );
      })}
      <circle className={`vcore-halo ${merged ? "merged" : anyRunning ? "running" : ""}`} cx="180" cy="150" r="54" fill="url(#core)" />
      <circle className={`vcore ${merged ? "merged" : ""}`} cx="180" cy="150" r="36" />
      <text x="180" y={merged ? 148 : 154} textAnchor="middle" className="vcore-text">
        {merged ? total : "PR"}
      </text>
      {merged && (
        <text x="180" y="166" textAnchor="middle" className="vcore-sub">
          findings
        </text>
      )}
      {NODES.map((n) => {
        const s = status[n.id];
        return (
          <g key={n.id} className={`vnode ${s}`} style={{ animationDelay: `${NODES.indexOf(n) * 0.35}s` }}>
            <circle className="vring" cx={n.x} cy={n.y} r="30" />
            <circle className="vdisc" cx={n.x} cy={n.y} r="26" />
            <text x={n.x} y={n.y + 6} textAnchor="middle" className="vicon">
              {s === "done" ? "✓" : s === "error" ? "!" : n.icon}
            </text>
            <text x={n.x} y={n.y + (n.y < 150 ? -38 : 46)} textAnchor="middle" className="vlabel">
              {n.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
