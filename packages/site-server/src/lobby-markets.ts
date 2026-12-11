import { lobbyMarkets, mostActiveMarket } from "@monyo-markets/contract";
import type { LobbyMarket, State } from "@monyo-markets/contract";

type MarketErrorLogger = (marketId: string, error: unknown) => void;

export function renderMarket<Rendered>(id: string, logError: MarketErrorLogger, render: () => Rendered): Rendered | undefined {
  try {
    return render();
  } catch (error) {
    logError(id, error);
  }
}

export function renderLobbyMarkets<Rendered>(
  state: State, now: number, logError: MarketErrorLogger,
  renderCard: (entry: LobbyMarket, isMostActive: boolean) => Rendered,
  renderFeature: ((entry: LobbyMarket) => Rendered) | undefined,
  candidates = lobbyMarkets(state, now),
) {
  const mostActive = mostActiveMarket(candidates, state.trades, now);
  const cards = candidates.flatMap((entry) => {
    const id = entry.market.id;
    const markup = renderMarket(id, logError,
      () => renderCard(entry, id === mostActive));
    return markup ? [{ entry, markup }] : [];
  });
  const entries = cards.map(({ entry }) => entry);
  const open = entries.filter((entry) => entry.status !== "locked");
  const next = renderFeature && open.reduce<LobbyMarket | undefined>((earliest, entry) =>
    !earliest || entry.remaining < earliest.remaining ? entry : earliest, undefined);
  const featured = next && renderFeature && renderMarket(next.market.id, logError,
    () => renderFeature(next));
  const dropped = candidates.length - cards.length;
  const heroFailed = next && !featured;
  const notice = dropped
    ? heroFailed ? "Some market content couldn't be shown."
      : `${dropped} ${dropped === 1 ? "market" : "markets"} couldn't be shown.`
    : heroFailed ? "Featured market couldn't be shown." : "";
  return { candidates, cards, entries, open, featured, notice };
}
