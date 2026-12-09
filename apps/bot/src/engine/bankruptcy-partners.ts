import { economyWeekMs } from "@monyo-markets/contract";
import type { TradeRecord } from "@monyo-markets/contract";

export function bankruptcyPartners(trades: readonly TradeRecord[], actorId: string, resetAt: string) {
  const end = Date.parse(resetAt);
  const start = end - economyWeekMs;
  const byMarket = new Map<string, Map<string, bigint>>();
  for (const trade of trades) {
    const at = Date.parse(trade.at);
    if (at < start || at > end) continue;
    const cash = BigInt(trade.credits);
    const net = trade.trade === "sell" ? cash : BigInt(trade.redeemed ?? 0) - cash;
    const byPlayer = byMarket.get(trade.marketId) ?? new Map<string, bigint>();
    byPlayer.set(trade.userId, (byPlayer.get(trade.userId) ?? 0n) + net);
    byMarket.set(trade.marketId, byPlayer);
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
