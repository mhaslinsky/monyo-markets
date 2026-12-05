import { choiceLiquidation, choicePriceBasisPoints, priceBasisPoints, sellProceeds } from "./pricing.ts";
import type { Shares } from "./pricing.ts";
import { getEntry } from "@monyo-markets/contract";
import type { LeaderboardRow, Market, MarketStatus, MarketView, Results, State } from "@monyo-markets/contract";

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

export function view(market: Market, now: number): MarketView {
  const { positions, earlyClosed, lastReopenedSettlementAt, ...summary } = market;
  if (market.choices) {
    return { ...summary, status: status(market, now),
      priceBasisPoints: choicePriceBasisPoints(market.outstanding, market.choices, market.liquidity) };
  }
  const yes = priceBasisPoints(market.outstanding.YES - market.outstanding.NO, market.liquidity);
  return { ...summary, status: status(market, now), priceBasisPoints: { YES: yes, NO: 10_000 - yes } };
}

export function markets(state: State, now: number): Results["markets"] {
  return Object.values(state.markets).map((entry) => view(entry, now));
}

export function positions(state: State, actorId: string, now: number): Results["positions"] {
  return Object.values(state.markets).flatMap((entry) => {
    const position = getEntry(entry.positions, actorId);
    return position ? [{ ...position, marketId: entry.id, status: status(entry, now),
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
    let equity = player.balance;
    for (const market of unsettled) {
      const position = getEntry(market.positions, userId);
      if (!position) continue;
      if (market.choices) {
        equity = integer(equity + choiceLiquidation(market.outstanding, position.shares, market.liquidity), "Equity");
        continue;
      }
      const { YES: yes, NO: no } = position.shares;
      const pairs = Math.min(yes, no);
      const excess = sellProceeds(market.outstanding as Shares, yes >= no ? "YES" : "NO", Math.abs(yes - no), market.liquidity);
      equity = integer(integer(equity + pairs, "Equity") + excess, "Equity");
    }
    return { userId, equity, bankruptcyCount: player.bankruptcyCount, ...choiceHoldings(unsettled, userId) };
  });
  return rows.sort((left, right) => {
    if (left.equity !== right.equity) return left.equity > right.equity ? -1 : 1;
    return left.userId < right.userId ? -1 : 1;
  });
}
