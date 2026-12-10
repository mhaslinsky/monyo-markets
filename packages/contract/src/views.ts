import { choicePriceBasisPoints, priceBasisPoints } from "./pricing.ts";
import { openPositionCostMicros, roundCostCredits } from "./position-cost.ts";
import { getEntry } from "./state.ts";
import type { LeaderboardRow, Market, MarketLink, MarketStatus, MarketView, Results, State, TradeRecord } from "./state.ts";

type LinkedMarkets = Readonly<Record<string, Pick<Market, "settlement">>>;

export function linkState(link: MarketLink, markets: LinkedMarkets): "pending" | "met" | "missed" | "voided" {
  const settlement = getEntry(markets, link.marketId)?.settlement;
  if (settlement === undefined || settlement?.status === "voided") return "voided";
  if (settlement === null) return "pending";
  return settlement.winner === link.outcome ? "met" : "missed";
}

export function marketResolutionRefusal(market: Pick<Market, "condition" | "settlement">, phase: MarketStatus,
  markets: LinkedMarkets): string | undefined {
  if (market.settlement?.status === "voided" && market.settlement.voidCause === "condition") return "Condition failed.";
  if (market.condition) {
    const condition = linkState(market.condition, markets);
    if (condition === "pending") return "Waiting for the linked market.";
    if (condition !== "met") return "Condition failed.";
  }
  if (phase !== "closed") return "Only a closed market can be resolved";
}

export function activeMarketDependents<TMarket extends Pick<Market, "condition" | "settlement">>(
  markets: readonly TMarket[], marketId: string,
): (TMarket & { condition: MarketLink })[] {
  return markets.filter((market): market is TMarket & { condition: MarketLink } =>
    market.condition?.marketId === marketId && market.settlement?.status !== "voided");
}

function integer(value: number, name: string, minimum = Number.MIN_SAFE_INTEGER): number {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`${name} must be a safe integer of at least ${minimum}`);
  }
  return value;
}

export function status(market: Market, now: number): MarketStatus {
  if (market.settlement) return market.settlement.status;
  return market.earlyClosed || now >= Date.parse(market.closeAt) ? "closed" : "open";
}

export function isUnsettled(market: Pick<Market, "settlement">): boolean {
  return market.settlement === null;
}

export const moderatorDecisionNotice = "A moderator will decide this one";

export function canUseCreatorFallback(roles: Pick<State, "admins" | "moderators">, creatorId: string): boolean {
  const staff = [...(roles.admins ?? []), ...(roles.moderators ?? [])];
  return staff.length > 0 && staff.every(userId => userId === creatorId);
}

export function hasTraded(market: Market, userId: string, trades: readonly TradeRecord[]): boolean {
  // Positions survive selling every share, even after older trades leave the log.
  return Object.hasOwn(market.positions, userId)
    || trades.some(trade => trade.marketId === market.id && trade.userId === userId);
}

export function creatorHasSettlementConflict(market: Market, trades: readonly TradeRecord[], markets: readonly Market[]): boolean {
  return hasTraded(market, market.creatorId, trades) || activeMarketDependents(markets, market.id)
    .some(dependent => hasTraded(dependent, market.creatorId, trades));
}

export function view(market: Market, now: number, trades: readonly TradeRecord[] = [],
  relatedMarkets: readonly Market[] = []): MarketView {
  const { positions, earlyClosed, lastReopenedSettlementAt, ...stored } = market;
  const summary = { ...stored, ...(creatorHasSettlementConflict(market, trades, relatedMarkets) && { creatorHasBet: true as const }) };
  if (market.choices) {
    return { ...summary, status: status(market, now),
      priceBasisPoints: choicePriceBasisPoints(market.outstanding, market.choices, market.liquidity) };
  }
  const yes = priceBasisPoints(market.outstanding.YES - market.outstanding.NO, market.liquidity);
  return { ...summary, status: status(market, now), priceBasisPoints: { YES: yes, NO: 10_000 - yes } };
}

export function markets(state: State, now: number): Results["markets"] {
  const entries = Object.values(state.markets);
  return entries.map(entry => view(entry, now, state.trades, entries));
}

export function positions(state: State, actorId: string, now: number): Results["positions"] {
  return Object.values(state.markets).flatMap((entry) => {
    const position = getEntry(entry.positions, actorId);
    return position ? [{ shares: position.shares, netCredits: position.netCredits, marketId: entry.id, status: status(entry, now),
      ...(entry.choices ? { choices: entry.choices } : {}) }] : [];
  });
}

export function choiceHoldings(markets: Market[], actorId: string): Pick<Results["balance"], "choiceHoldings"> {
  const holdings = markets.flatMap(({ choices, positions, question }) => {
    const position = getEntry(positions, actorId);
    return choices && position && choices.some((label) => position.shares[label] > 0)
      ? [{ question, choices, shares: position.shares }] : [];
  });
  return holdings.length ? { choiceHoldings: holdings } : {};
}

export function leaderboard(state: State): LeaderboardRow[] {
  const unsettled = Object.values(state.markets).filter(isUnsettled);
  const rows = Object.entries(state.players).map(([userId, player]) => {
    const equity = playerEquity(unsettled, userId, player.balance);
    return { userId, equity, bankruptcyCount: player.bankruptcyCount, ...choiceHoldings(unsettled, userId) };
  });
  return rows.sort((left, right) => {
    if (left.equity !== right.equity) return left.equity > right.equity ? -1 : 1;
    return left.userId < right.userId ? -1 : 1;
  });
}

export function playerEquity(unsettled: Market[], userId: string, balance: number): number {
  let cost = 0n;
  for (const market of unsettled) {
    const position = getEntry(market.positions, userId);
    if (position) cost += openPositionCostMicros(market, position);
  }
  return integer(Number(BigInt(balance) + roundCostCredits(cost)), "Equity");
}
