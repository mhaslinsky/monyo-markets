import { createHash } from "node:crypto";
import { getEntry, isUtcDate } from "./state.ts";
import type { Market, State } from "./state.ts";
import { tradeReversal, tradesToUndo } from "./trade-undo.ts";
import { linkState, marketResolutionRefusal, parlayState } from "./views.ts";

export type SettleNow = { kind: "settleNow"; marketId: string; winner: string; eventAt: string; preview: string };
type DependentOutcome = {
  id: string; question: string; outcome: ReturnType<typeof parlayState> | "conditionVoided"; settled: boolean; lateTrades: number;
};

export function planSettleNow(state: State, marketId: string, winner: string, eventAt: string, now?: number) {
  const market = getEntry(state.markets, marketId);
  if (!market || market.deletedAt) throw new Error("Market not found");
  if (market.settlement) throw new Error("Market is already settled.");
  const refusal = marketResolutionRefusal(market, "closed", state.markets);
  if (refusal) throw new Error(refusal);
  if (!(market.choices ?? ["YES", "NO"]).includes(winner)) throw new Error("Select a winner.");
  if (!isUtcDate(eventAt)) throw new Error("Enter a valid event time.");
  const eventTime = Date.parse(eventAt);
  if (now !== undefined && eventTime > now) throw new Error("Event time cannot be in the future.");
  if (eventTime < Math.floor(Date.parse(market.createdAt) / 60_000) * 60_000) {
    throw new Error("Event time cannot be before the market opened.");
  }

  const trades = tradesToUndo(state, market, eventAt);
  const plan = trades.length ? tradeReversal(state, market, trades)
    : { market, trades, players: new Map<string, never>(), conflicts: [] as string[], outstanding: market.outstanding };
  for (const [userId, { position, delta }] of plan.players) {
    const reversal = (position.tradeReversal ?? 0) + delta;
    if (!Number.isSafeInteger(reversal)) plan.conflicts.push(`${userId} would have a trade reversal outside the supported range.`);
    else position.tradeReversal = reversal;
  }
  const payouts = Object.keys(market.positions).sort().flatMap(userId => {
    const position = plan.players.get(userId)?.position ?? market.positions[userId];
    const credits = position.shares[winner];
    return credits > 0 ? [{ userId, credits }] : [];
  });
  const settlement = { status: "resolved", winner } satisfies Market["settlement"];
  const projected = { ...state.markets, [marketId]: { settlement } };
  const lateByMarket = new Map<string, number>();
  for (const trade of state.trades) {
    if (!trade.undoId && trade.at >= eventAt) lateByMarket.set(trade.marketId, (lateByMarket.get(trade.marketId) ?? 0) + 1);
  }
  const dependents = Object.keys(state.markets).sort().flatMap<DependentOutcome>(id => {
    const { legs, condition, question, settlement, deletedAt } = state.markets[id];
    if (deletedAt) return [];
    if (legs?.some(leg => leg.marketId === marketId)) {
      const voided = settlement?.status === "voided";
      const outcome = voided ? "voided" : parlayState(legs, projected);
      return [{ id, question, outcome, settled: settlement !== null, lateTrades: voided ? 0 : lateByMarket.get(id) ?? 0 }];
    }
    if (condition?.marketId === marketId && settlement?.status !== "voided" && linkState(condition, projected) !== "met") {
      return [{ id, question, outcome: "conditionVoided" as const, settled: settlement !== null, lateTrades: 0 }];
    }
    return [];
  });
  const lateParlayTrades = dependents.reduce((total, dependent) => total + dependent.lateTrades, 0);
  const canonical = [
    "settleNow", marketId, winner, eventAt,
    trades.map(({ userId, trade, side, shares, credits, prices, at, fee, redeemed }) =>
      [userId, trade, side, shares, credits, Object.entries(prices).sort(), at, fee, redeemed]),
    Array.from(plan.players, ([userId, { delta, fee, balance, position }]) =>
      [userId, delta, fee, balance, position.netCredits, Object.entries(position.shares).sort(), position.tradeReversal]),
    plan.conflicts, payouts, dependents, lateParlayTrades,
  ];
  const preview = createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
  return { ...plan, payouts, dependents, lateParlayTrades, preview };
}
