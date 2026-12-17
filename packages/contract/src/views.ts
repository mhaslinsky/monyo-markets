import { choicePriceBasisPoints, priceBasisPoints, pricingShares } from "./pricing.ts";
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

export function parlayState(legs: readonly MarketLink[], markets: LinkedMarkets): "pending" | "yes" | "no" | "voided" {
  const results = legs.map(leg => linkState(leg, markets));
  if (results.includes("missed")) return "no";
  if (results.includes("voided")) return "voided";
  return results.every(result => result === "met") ? "yes" : "pending";
}

export function parlayCriteria(): string {
  return "Resolves NO when any leg misses and stays NO if another leg is later voided. If no leg has missed, any voided leg voids and refunds the parlay. Resolves YES when every leg hits. A voided parlay stays voided.";
}

export function marketLinks(market: Pick<Market, "condition" | "legs">): readonly MarketLink[] {
  return market.legs ?? (market.condition ? [market.condition] : []);
}

export function marketResolutionRefusal(market: Pick<Market, "condition" | "legs" | "settlement">, phase: MarketStatus,
  markets: LinkedMarkets): string | undefined {
  if (market.legs) return "Parlays settle from their legs.";
  if (market.settlement?.status === "voided" && market.settlement.voidCause === "condition") return "Condition failed.";
  if (market.condition) {
    const condition = linkState(market.condition, markets);
    if (condition === "pending") return "Waiting for the linked market.";
    if (condition !== "met") return "Condition failed.";
  }
  if (phase !== "closed") return "Only a closed market can be resolved";
}

export function activeMarketDependents<TMarket extends Pick<Market, "condition" | "legs" | "settlement">>(
  markets: readonly TMarket[], marketId: string,
): TMarket[] {
  return markets.filter(market => market.settlement?.status !== "voided"
    && marketLinks(market).some(link => link.marketId === marketId));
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

export function deleteMarketParlayRefusal(markets: State["markets"], marketId: string): string | undefined {
  const parlay = Object.values(markets).find(candidate =>
    isUnsettled(candidate) && candidate.legs?.some(leg => leg.marketId === marketId));
  if (parlay) return `Unsettled parlay: "${parlay.question.slice(0, 160)}"`;
}

export const moderatorDecisionNotice = "A moderator will decide this one";

/** Admins, and a creator who is the only staff member, may settle a market they bet on; the action is audited. */
export function canUseCreatorFallback(roles: Pick<State, "admins" | "moderators">, creatorId: string): boolean {
  if (roles.admins?.includes(creatorId)) return true;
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
  const { YES, NO } = pricingShares(market);
  const yes = priceBasisPoints(YES - NO, market.liquidity);
  return { ...summary, status: status(market, now), priceBasisPoints: { YES: yes, NO: 10_000 - yes } };
}

export function markets(state: State, now: number): Results["markets"] {
  const entries = Object.values(state.markets).filter(market => !market.deletedAt);
  return entries.map(entry => view(entry, now, state.trades, entries));
}

export function positions(state: State, actorId: string, now: number): Results["positions"] {
  return Object.values(state.markets).flatMap((entry) => {
    if (entry.deletedAt) return [];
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
