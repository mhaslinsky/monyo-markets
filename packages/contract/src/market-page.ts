import { HOUR, isMarketId, outcomes } from "./lobby.ts";
import type { LobbyMarket } from "./lobby.ts";
import { getEntry } from "./state.ts";
import type { Market, MarketView, State, TradeRecord } from "./state.ts";
import { view } from "./views.ts";

export function findMarket(state: State, id: string, includeDeleted = false) {
  const stored = isMarketId(id) ? getEntry(state.markets, id) : undefined;
  if (!stored || stored.id !== id || (stored.deletedAt && !includeDeleted)) return undefined;
  return stored;
}

export function marketPageEntry(stored: Market, now: number, trades?: readonly TradeRecord[]): LobbyMarket {
  const market = view(stored, now, trades);
  const remaining = Date.parse(market.closeAt) - now;
  const status = market.status !== "open" ? "locked" : remaining < 72 * HOUR ? "soon" : "live";
  return { market, status, created: Date.parse(market.createdAt), remaining, earlyClosed: stored.earlyClosed };
}

export const plotWidth = 600;
const plotHeight = 160;
export const plotY = (price: number) => 12 + (1 - price / 10_000) * plotHeight;

function validPrice(price: number) {
  return Number.isInteger(price) && price >= 0 && price <= 10_000;
}

export function marketHistory(market: MarketView, trades: readonly TradeRecord[]) {
  const options = outcomes(market);
  const series = market.choices ? options : options.filter(({ label }) => label === "YES");
  const records = trades.filter((trade) => !trade.undoId && trade.marketId === market.id &&
    options.some(({ label }) => label === trade.side) && series.every(({ label }) => validPrice(trade.prices?.[label])));
  const indexX = (index: number) => records.length === 1 ? plotWidth / 2
    : 28 + index * (plotWidth - 50) / (records.length - 1);
  return { series, records, indexX };
}
