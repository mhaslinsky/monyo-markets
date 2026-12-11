import { economyWeekMs, getEntry } from "@monyo-markets/contract";
import type { State } from "@monyo-markets/contract";

export function bankruptcyPartners(state: Pick<State, "economy" | "markets">, actorId: string, resetAt: string) {
  const end = Date.parse(resetAt);
  const start = end - economyWeekMs;
  const byMarket = new Map<string, Map<string, bigint>>();
  for (const { at, marketId, userId, amount, fee } of state.economy ?? []) {
    if (!marketId || fee) continue;
    const time = Date.parse(at);
    if (time < start || time > end) continue;
    if (getEntry(state.markets, marketId)?.settlement?.status === "voided") continue;
    const byPlayer = byMarket.get(marketId) ?? new Map<string, bigint>();
    byPlayer.set(userId, (byPlayer.get(userId) ?? 0n) + BigInt(amount));
    byMarket.set(marketId, byPlayer);
  }

  const totals = new Map<string, bigint>();
  for (const byPlayer of byMarket.values()) {
    const loss = -(byPlayer.get(actorId) ?? 0n);
    if (loss <= 0n) continue;
    // Shared-market cash flow is an estimate: cap each partner's gain at the reset player's loss in that market.
    for (const [partnerId, gain] of byPlayer) {
      if (gain <= 0n) continue;
      const toward = gain < loss ? gain : loss;
      totals.set(partnerId, (totals.get(partnerId) ?? 0n) + toward);
    }
  }
  const ranked = [...totals].sort(([leftId, left], [rightId, right]) => {
    if (left === right) return leftId.localeCompare(rightId);
    return left > right ? -1 : 1;
  });
  return ranked.slice(0, 3);
}
