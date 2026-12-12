export function ParlayLegOutcome({ outcome }: { outcome: string }) {
  const color = outcome === "YES" ? " yes" : outcome === "NO" ? " no" : "";
  return <strong className={`parlay-leg-outcome choice-name${color}`} title={outcome}>{outcome}</strong>;
}
