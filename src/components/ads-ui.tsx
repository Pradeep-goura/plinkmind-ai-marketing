// Small pieces shared by the ads pages.
const STATES: Record<string, { label: string; className: string }> = {
  new: { label: "New", className: "bg-idle-soft text-idle" },
  scanning: { label: "Reading website", className: "bg-ultra-soft text-ultra-dark" },
  researching: { label: "Researching", className: "bg-ultra-soft text-ultra-dark" },
  studying: { label: "Studying Instagram", className: "bg-ultra-soft text-ultra-dark" },
  generating: { label: "Making ads", className: "bg-ultra-soft text-ultra-dark" },
  launching: { label: "Sending to Meta", className: "bg-ultra-soft text-ultra-dark" },
  ready: { label: "Ready", className: "bg-good-soft text-good" },
  failed: { label: "Failed", className: "bg-bad-soft text-bad" },
  draft: { label: "Draft", className: "bg-idle-soft text-idle" },
  approved: { label: "Approved", className: "bg-good-soft text-good" },
  rejected: { label: "Rejected", className: "bg-plane-2 text-ink-3" },
  launched: { label: "In Meta", className: "bg-ultra-soft text-ultra-dark" },
  paused: { label: "Paused", className: "bg-warn-soft text-warn" },
  winner: { label: "Winner", className: "bg-good-soft text-good" },
  loser: { label: "Loser", className: "bg-bad-soft text-bad" },
  learning: { label: "Still learning", className: "bg-idle-soft text-idle" },
};

export const BUSY_STATES = ["scanning", "researching", "generating", "launching", "studying"];

export function AdBadge({ state }: { state: string }) {
  const s = STATES[state] ?? { label: state, className: "bg-idle-soft text-idle" };
  return <span className={`inline-block whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-semibold ${s.className}`}>{s.label}</span>;
}

export { AGENT_NAME } from "@/ads/agent-name";
