import { oddsPercent, outcomes, ranked } from "./lobby.ts";
import type { LobbyMarket } from "./lobby.ts";

export const filters = [
  ["all", "All"], ["live", "Live"], ["soon", "Closing soon"], ["locked", "Awaiting result"],
] as const;

export function tickerContents(entries: readonly LobbyMarket[], onError?: (id: string, error: unknown) => void) {
  // Use a conservative text width and the smallest fixed item width to fill a 2560 px screen.
  const minimumHalfWidth = 2800;
  const characterWidth = 6;
  const fixedItemWidth = 58;
  const items = entries.flatMap(({ market, status }) => {
    try {
      const odds = market.choices ? ranked(market).slice(0, 3) : outcomes(market);
      const prices = odds.map(({ label, price, color }) => ({ text: `${label} ${oddsPercent(price)}%`, color }));
      const textLength = prices.reduce((length, price) => length + price.text.length, market.question.length);
      const estimatedWidth = fixedItemWidth + characterWidth * textLength;
      return [{ id: market.id, question: market.question, status, prices, estimatedWidth }];
    } catch (error) {
      if (!onError) throw error;
      onError(market.id, error);
      return [];
    }
  });
  const setWidth = items.reduce((width, item) => width + item.estimatedWidth, 0);
  const repeatCount = setWidth ? Math.ceil(minimumHalfWidth / setWidth) - 1 : 0;
  return { items, repeatCount };
}
