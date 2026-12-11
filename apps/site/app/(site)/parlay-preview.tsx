import { activeMarketDependents, parlayState } from "@monyo-markets/contract";
import type { Market, State } from "@monyo-markets/contract";
import { marketPath } from "@monyo-markets/site-server";

export function ParlayPreview({ markets, marketId, settlement }: {
  markets: State["markets"]; marketId: string; settlement: Market["settlement"];
}) {
  const projected = { ...markets, [marketId]: { settlement } };
  const changes = activeMarketDependents(Object.values(markets), marketId).flatMap(parlay => {
    if (!parlay.legs) return [];
    const result = parlayState(parlay.legs, projected);
    if (result === "voided") return [{ parlay, change: parlay.settlement?.status === "resolved"
      ? "Will be voided · Payouts will be taken back" : "Will be voided" }];
    if (parlay.settlement?.status === "resolved") {
      return result === "pending" ? [{ parlay, change: "Payouts will be taken back" }] : [];
    }
    return result === "pending" ? [] : [{ parlay, change: `Will pay ${result.toUpperCase()}` }];
  });
  if (!changes.length) return null;
  return <div className="rounded-[10px] bg-surface-2 p-2.5 text-sm wrap-anywhere">
    <p className="m-0 font-bold">Affected parlays</p>
    <ul className="m-0 mt-1 grid list-disc gap-1 pl-4">
      {changes.map(({ parlay, change }) => <li key={parlay.id}>
        <a className="underline" href={marketPath(parlay.id)}>{parlay.question}</a>
        <strong className="block">{change}</strong>
      </li>)}
    </ul>
  </div>;
}
