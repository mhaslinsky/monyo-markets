import type { LeaderboardRow, MarketView, Position } from "./state.ts";
import type { SiteProfile } from "./profiles.ts";

export const credits = new Intl.NumberFormat("en-US");

export const results = {
  won: { label: "Won", form: "W", title: "Win" },
  lost: { label: "Lost", form: "L", title: "Loss" },
  void: { label: "Void", form: "V", title: "Void" },
  even: { label: "Even", form: "E", title: "Broke even" },
};

export type Profiles = ReadonlyMap<string, SiteProfile>;
export type Holding = Position & Pick<MarketView, "choices">;
export type Settled = { market: MarketView; position: Holding; result: keyof typeof results; date: number };

export function holdings(position: Holding) {
  return (position.choices ?? ["YES", "NO"]).flatMap((label, index) => {
    const count = position.shares[label];
    return count > 0 ? [{ label, count, color: position.choices ? `s-choice choice-${index + 1}` :
      label === "YES" ? "s-yes" : "s-no" }] : [];
  });
}

export function settledPositions(entries: MarketView[], byMarket: ReadonlyMap<MarketView, Holding>): Settled[] {
  return entries.flatMap((market): Settled[] => {
    if (!market.settlement) return [];
    const position = byMarket.get(market);
    if (!position) return [];
    const result = market.settlement.status === "voided" ? "void" :
      position.netCredits > 0 ? "won" : position.netCredits < 0 ? "lost" : "even";
    return [{ market, position, result, date: Date.parse(market.settlement.settledAt ?? "") }];
  }).sort((left, right) => (Number.isFinite(right.date) ? right.date : -Infinity) -
    (Number.isFinite(left.date) ? left.date : -Infinity) ||
    Date.parse(right.market.closeAt) - Date.parse(left.market.closeAt));
}

export function equityGap(row: LeaderboardRow, other: LeaderboardRow, ahead: string | null) {
  const gap = BigInt(row.equity) - BigInt(other.equity);
  if (ahead) return gap === 0n ? `Tied with ${ahead}` : `${credits.format(-gap + 1n)} to pass ${ahead}`;
  if (gap === 0n) return "Tied with you";
  return gap > 0n ? `${credits.format(gap)} ahead of you` : `${credits.format(-gap)} behind you`;
}
