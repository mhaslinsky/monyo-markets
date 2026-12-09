import { getEntry } from "./state.ts";
import type { MarketView, State, TradeRecord } from "./state.ts";
import { MARKET_BOT_PROFILE } from "./profiles.ts";
import type { SiteProfile } from "./profiles.ts";
import { HOUR, remainingParts } from "./countdown.ts";
import { markets, positions } from "./views.ts";

export { HOUR, remainingParts } from "./countdown.ts";
export const number = new Intl.NumberFormat("en-US");
export const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric",
  hour: "numeric", minute: "2-digit",
});

export type LobbyMarket = {
  market: MarketView;
  created: number;
  remaining: number;
  earlyClosed: boolean;
  status: "live" | "soon" | "locked";
};
export type Outcome = { label: string; price: number; color: string };

export function isMarketId(id: string) {
  return id.length === 36 && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
}

function tradeTime(trade: TradeRecord) {
  if (!trade || typeof trade.marketId !== "string" || typeof trade.at !== "string") return undefined;
  const time = Date.parse(trade.at);
  return Number.isFinite(time) ? time : undefined;
}

export function lobbyMarkets(state: State, now: number, summaries = markets(state, now)): LobbyMarket[] {
  const latestTrade = new Map<string, number>();
  for (const trade of state.trades) {
    if (trade.undoId) continue;
    const time = tradeTime(trade);
    if (time === undefined) continue;
    latestTrade.set(trade.marketId, Math.max(time, latestTrade.get(trade.marketId) ?? -Infinity));
  }
  return summaries.filter((market) => market.settlement === null).map((market): LobbyMarket => {
    const remaining = Date.parse(market.closeAt) - now;
    return {
      market, created: Date.parse(market.createdAt), remaining,
      earlyClosed: getEntry(state.markets, market.id)?.earlyClosed === true,
      status: market.status === "closed" ? "locked" : remaining < 72 * HOUR ? "soon" : "live",
    };
  }).sort((left, right) => {
    const leftClosed = left.status === "locked";
    const rightClosed = right.status === "locked";
    if (leftClosed !== rightClosed) return Number(leftClosed) - Number(rightClosed);
    if (!leftClosed) {
      const leftTrade = latestTrade.get(left.market.id);
      const rightTrade = latestTrade.get(right.market.id);
      if (leftTrade !== rightTrade) return (rightTrade ?? -Infinity) - (leftTrade ?? -Infinity);
    }
    return right.created - left.created;
  });
}

export function mostActiveMarket(entries: LobbyMarket[], trades: readonly TradeRecord[], now: number) {
  const openIds = new Set(entries.filter(({ status }) => status !== "locked").map(({ market }) => market.id));
  const activity = new Map<string, { count: number; latest: number }>();
  const cutoff = now - 24 * HOUR;

  for (const trade of trades) {
    if (trade.undoId) continue;
    const time = tradeTime(trade);
    if (time === undefined || time < cutoff || time >= now || !openIds.has(trade.marketId)) continue;
    const previous = activity.get(trade.marketId);
    activity.set(trade.marketId, {
      count: (previous?.count ?? 0) + 1,
      latest: Math.max(previous?.latest ?? time, time),
    });
  }

  let winner: string | undefined;
  let best = { count: 0, latest: -Infinity };
  for (const [id, recent] of activity) {
    if (recent.count > best.count || (recent.count === best.count && recent.latest > best.latest)) {
      winner = id;
      best = recent;
    }
  }
  return winner;
}

export function outcomes(market: MarketView): Outcome[] {
  const yes = market.priceBasisPoints.YES;
  const labels = market.choices ?? ["YES", "NO"];
  return labels.map((label, index) => ({
    label, price: market.choices || label === "YES" ? market.priceBasisPoints[label] : 10_000 - yes,
    color: market.choices ? `choice-${index + 1}` : label === "YES" ? "yes" : "no",
  }));
}

export function ranked(market: MarketView) {
  return outcomes(market).sort((left, right) => right.price - left.price);
}

export function leadingOutcomes(market: MarketView) {
  const labels = market.choices ?? ["YES", "NO"];
  const highestShares = Math.max(...labels.map((label) => market.outstanding[label]));
  return labels.filter((label) => market.outstanding[label] === highestShares);
}

export function relativeTime(entry: LobbyMarket) {
  if (entry.earlyClosed) return "Closed early";
  const { days, hours, minutes } = remainingParts(Math.abs(entry.remaining));
  const time = days ? `${days}d ${hours}h` : hours ? `${hours}h` : `${minutes}m`;
  return entry.status === "locked" ? `Closed ${time} ago` : `Closes in ${time}`;
}

export function oddsPercent(price: number) {
  return price > 0 && price < 100 ? "<1" : String(Math.round(price / 100));
}

export function payout(price: number) {
  return price > 0 ? `${(10_000 / price).toFixed(2)}x` : "–";
}

export function avatarDetails(id: string, profiles: ReadonlyMap<string, SiteProfile>, ring = false) {
  const profile = profiles.get(id);
  const name = profile?.name ?? id;
  const words = name.trim().split(/\s+/);
  const initials = (words.length > 1 ? words.slice(0, 2).map((word) => Array.from(word)[0]).join("")
    : Array.from(words[0]).slice(0, 2).join("")).toUpperCase();
  const color = Array.from(id).reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 10, 0);
  const bot = profile?.image === MARKET_BOT_PROFILE.image;
  const classes = `av choice-${color + 1}${ring ? " av-ring" : ""}`;
  return { image: profile?.image, initials, classes, alt: bot ? MARKET_BOT_PROFILE.name : "" };
}

export function holdingLabel(holding: ReturnType<typeof positions>[number] | undefined) {
  return Object.entries(holding?.shares ?? {}).filter(([, count]) => count > 0)
    .map(([label, count]) => `${number.format(count)} ${label}`).join(", ");
}

export function viewerCanBet({ market, status }: LobbyMarket, viewer: string) {
  return market.status === "open" && status !== "locked" && !market.excludedIds.includes(viewer)
    && !(market.creatorWontBet && market.creatorId === viewer);
}

export function marketSlackLink(entry: LobbyMarket, viewer: string, workspaceUrl: string) {
  const { market } = entry;
  if (!market.post) return undefined;
  const { channel, ts } = market.post;
  if (!/^[CGD][A-Z0-9]{2,}$/.test(channel) || !/^\d+\.\d+$/.test(ts)) return undefined;
  const timestamp = ts.replace(".", "");
  return { canBet: viewerCanBet(entry, viewer), href: `${workspaceUrl}archives/${channel}/p${timestamp}` };
}

export function marketVolume(market: MarketView) {
  const shares = (market.choices ?? ["YES", "NO"]).reduce((total, label) => total + market.outstanding[label], 0);
  const split = market.choices ? `${market.choices.length} choices`
    : shares > 0 ? `${Math.round(100 * market.outstanding.YES / shares)}% on YES` : "";
  return { shares, split };
}
