import type { SiteTheme } from "@monyo-markets/contract";
import { renderCardArt } from "./site-card-art-render.ts";
import { document, html } from "./site-html.ts";
import { coin, flame, icon } from "./site-lobby-icons.ts";
import type { SiteProfile } from "@monyo-markets/contract";
import { getEntry } from "@monyo-markets/contract";
import type { MarketView, State, TradeRecord } from "@monyo-markets/contract";
import { markets, positions } from "@monyo-markets/contract";

export const HOUR = 3_600_000;
export const number = new Intl.NumberFormat("en-US");
export const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric",
  hour: "numeric", minute: "2-digit",
});
const tabs = [
  ["markets", "Markets", "/"], ["results", "Results", "/results"],
  ["leaderboard", "Leaderboard", "/leaderboard"], ["me", "Me", "/me"],
] as const;
const enabledTabs: ReadonlySet<(typeof tabs)[number][0]> = new Set(["markets", "results", "leaderboard", "me"]);
const filters = [
  ["all", "All"], ["live", "Live"], ["soon", "Closing soon"], ["locked", "Awaiting result"],
] as const;

type Markup = ReturnType<typeof html>;
type MarketErrorLogger = (marketId: string, error: unknown) => void;
type Profiles = ReadonlyMap<string, SiteProfile>;
export type LobbyMarket = {
  market: MarketView;
  created: number;
  remaining: number;
  earlyClosed: boolean;
  status: "live" | "soon" | "locked";
};
type Outcome = { label: string; price: number; color: string };
type Holding = ReturnType<typeof positions>[number];

const empty = html``;
export const append = (parts: Markup[]) => parts.reduce((before, next) => html`${before}${next}`, empty);
export function isMarketId(id: string) {
  return id.length === 36 && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
}

export function marketTitle({ id, question }: MarketView) {
  return isMarketId(id) ? html`<a href="/markets/${id}">${question}</a>` : html`${question}`;
}

export function renderMarket(id: string, logError: MarketErrorLogger, render: () => Markup): Markup | undefined {
  try {
    return render();
  } catch (error) {
    logError(id, error);
  }
}

function tradeTime(trade: TradeRecord) {
  if (!trade || typeof trade.marketId !== "string" || typeof trade.at !== "string") return undefined;
  const time = Date.parse(trade.at);
  return Number.isFinite(time) ? time : undefined;
}

export function lobbyMarkets(state: State, now: number, summaries = markets(state, now)): LobbyMarket[] {
  const latestTrade = new Map<string, number>();
  for (const trade of state.trades) {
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

function mostActiveMarket(entries: LobbyMarket[], trades: readonly TradeRecord[], now: number) {
  const openIds = new Set(entries.filter(({ status }) => status !== "locked").map(({ market }) => market.id));
  const activity = new Map<string, { count: number; latest: number }>();
  const cutoff = now - 24 * HOUR;

  for (const trade of trades) {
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

function ranked(market: MarketView) {
  return outcomes(market).sort((left, right) => right.price - left.price);
}

export function leadingOutcomes(market: MarketView) {
  const labels = market.choices ?? ["YES", "NO"];
  const highestShares = Math.max(...labels.map((label) => market.outstanding[label]));
  return labels.filter((label) => market.outstanding[label] === highestShares);
}

export function statusPill(status: LobbyMarket["status"]) {
  if (status === "locked") return html`<span class="pill pill-locked">${icon("lock")}Awaiting result</span>`;
  if (status === "soon") return html`<span class="pill pill-soon">${flame}Closing soon</span>`;
  return html`<span class="pill pill-live"><span class="dot"></span>Live</span>`;
}

export function remainingParts(duration: number) {
  const seconds = Math.floor(Math.max(0, duration) / 1000);
  return {
    days: Math.floor(seconds / 86_400),
    hours: Math.floor(seconds / 3600) % 24,
    minutes: Math.floor(seconds / 60) % 60,
    seconds: seconds % 60,
  };
}

export function relativeTime(entry: LobbyMarket) {
  if (entry.earlyClosed) return "Closed early";
  const { days, hours, minutes } = remainingParts(Math.abs(entry.remaining));
  const time = days ? `${days}d ${hours}h` : hours ? `${hours}h` : `${minutes}m`;
  return entry.status === "locked" ? `Closed ${time} ago` : `Closes in ${time}`;
}

export function avatar(id: string, profiles: Profiles, ring = false) {
  const profile = profiles.get(id);
  const name = profile?.name ?? id;
  const words = name.trim().split(/\s+/);
  const initials = (words.length > 1 ? words.slice(0, 2).map((word) => Array.from(word)[0]).join("")
    : Array.from(words[0]).slice(0, 2).join("")).toUpperCase();
  const color = Array.from(id).reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 10, 0);
  const classes = `av choice-${color + 1}${ring ? " av-ring" : ""}`;
  return profile?.image
    ? html`<img class="${classes}" src="${profile.image}" alt="" referrerpolicy="no-referrer">`
    : html`<span class="${classes}" aria-hidden="true">${initials}</span>`;
}

function creator(market: MarketView, viewer: string, profiles: Profiles, holding: Holding | undefined) {
  const name = profiles.get(market.creatorId)?.name ?? market.creatorId;
  const shares = Object.entries(holding?.shares ?? {}).filter(([, count]) => count > 0)
    .map(([label, count]) => `${number.format(count)} ${label}`).join(", ");
  return html`${avatar(market.creatorId, profiles)}<span>by ${name}</span>
    ${market.choices ? html`<span class="chip-kind">Multiple choice</span>` : empty}
    ${market.creatorId === viewer ? html`<span class="chip-mine">Your market</span>` : empty}
    ${shares ? html`<span class="chip-you">${coin}You hold ${shares}</span>` : empty}`;
}

export function slackLink(entry: LobbyMarket, viewer: string, workspaceUrl: string, large = false) {
  const { market, status } = entry;
  if (!market.post) return undefined;
  const { channel, ts } = market.post;
  if (!/^[CGD][A-Z0-9]{2,}$/.test(channel) || !/^\d+\.\d+$/.test(ts)) return undefined;
  const timestamp = ts.replace(".", "");
  const canBet = market.status === "open" && status !== "locked" && !market.excludedIds.includes(viewer);
  return html`<a class="btn ${canBet ? "btn-slack" : "btn-ghost"} ${large ? "btn-xl" : ""}"
    href="${workspaceUrl}archives/${channel}/p${timestamp}">${icon("slack")}${canBet ? "Bet in Slack" : "Open in Slack"}</a>`;
}

export function oddsPercent(price: number) {
  return price > 0 && price < 100 ? "<1" : String(Math.round(price / 100));
}

function payout(price: number) {
  return price > 0 ? `${(10_000 / price).toFixed(2)}x` : "–";
}

function oddsBar(odds: Outcome[]) {
  let offset = 0;
  return html`<svg class="bar" viewBox="0 0 10000 7" preserveAspectRatio="none" aria-hidden="true">
    ${append(odds.map(({ price, color }) => {
      const start = offset;
      offset += price;
      return html`<rect class="odds-fill ${color}" x="${start}" width="${price}" height="7"/>`;
    }))}
  </svg>`;
}

export function marketOdds(entry: LobbyMarket, large = false) {
  const { market, status } = entry;
  const odds = market.choices ? ranked(market) : outcomes(market);
  const final = status === "locked";
  const leaders = market.choices ? leadingOutcomes(market) : [];
  const favorite = leaders.length === 1 ? leaders[0] : undefined;
  const shown = large ? odds : odds.slice(0, 3);
  const rows = market.choices ? html`<div class="ch-list">${append(shown.map(({ label, price, color }) =>
    html`<div class="ch-row ${color}">
      <svg class="ch-fill" viewBox="0 0 10000 1" preserveAspectRatio="none" aria-hidden="true">
        <rect width="${price}" height="1"/>
      </svg>
      <span class="ch-dot"></span><span class="ch-label">${label}</span>
      ${label === favorite ? html`<span class="ch-fav">Fav</span>` : empty}
      <b class="ch-px">${oddsPercent(price)}<small>%</small></b><span class="ch-mult">${final ? "final" : payout(price)}</span>
    </div>`))}
    ${odds.length > shown.length ? html`<span class="ch-more">+${odds.length - shown.length} more choices</span>` : empty}
  </div>` : append(odds.map(({ label, price, color }) =>
    html`<div class="tile tile-${color} ${large ? "tile-lg" : ""}">
      <span class="tile-l"><span class="tile-side">${label}</span>
        <span class="tile-mult">${final ? "final" : `pays ${payout(price)}`}</span></span>
      <span class="tile-px">${oddsPercent(price)}<small>%</small></span>
    </div>`));
  return html`${rows}${oddsBar(odds)}`;
}

function card(
  entry: LobbyMarket, viewer: string, profiles: Profiles, holding: Holding | undefined, now: number,
  workspaceUrl: string, isMostActive: boolean,
) {
  const { market, status, created } = entry;
  const isNew = now >= created && now - created < 48 * HOUR;
  const isLongshot = status !== "locked" && outcomes(market).some(({ price }) => price <= 1_000);
  const tags = [
    isNew ? html`<span class="pill pill-new">New</span>` : empty,
    isMostActive ? html`<span class="pill tag-most-action">Most action</span>` : empty,
    isLongshot ? html`<span class="pill tag-longshot">Longshot</span>` : empty,
  ];
  const shares = (market.choices ?? ["YES", "NO"]).reduce((total, label) => total + market.outstanding[label], 0);
  const split = market.choices ? `${market.choices.length} choices`
    : shares > 0 ? `${Math.round(100 * market.outstanding.YES / shares)}% on YES` : "";
  const excluded = market.excludedIds.map((id) => profiles.get(id)?.name ?? id);
  return html`<article class="mkt is-${status}">
    <div class="mkt-status">${statusPill(status)}
      <span class="mkt-when ${status === "soon" ? "is-hot" : ""}">${icon(status === "locked" ? "lock" : "clock")}${relativeTime(entry)}</span>
      <span class="mkt-tags">${append(tags)}</span>
    </div>
    <h3 class="mkt-q">${marketTitle(market)}</h3>
    <div class="mkt-by">${creator(market, viewer, profiles, holding)}</div>
    ${excluded.length ? html`<span class="mkt-x">${icon("excluded")}${"Can't bet: " + excluded.join(", ")}</span>` : empty}
    <div class="mkt-odds ${status === "locked" ? "is-final" : ""}">${marketOdds(entry)}</div>
    <div class="mkt-foot">
      <span class="mkt-vol"><b>${number.format(shares)}</b> shares in play${split ? html`<span class="mkt-split"><i> · </i>${split}</span>` : empty}</span>
      ${slackLink(entry, viewer, workspaceUrl) ?? empty}
    </div>
  </article>`;
}

function feature(entry: LobbyMarket, viewer: string, profiles: Profiles, holding: Holding | undefined, workspaceUrl: string) {
  const { market, status, remaining } = entry;
  const { days, hours, minutes } = remainingParts(remaining);
  const cells = [[days, "days"], [hours, "hrs"], [minutes, "min"]] as const;
  return html`<article class="feature" aria-label="Closing soonest">
    <div class="feature-head">
      <div class="market-sleeve">
        <div>
          <div class="feature-top">${statusPill(status)}<span class="feature-kicker">Last call</span></div>
          <h2 class="feature-q">${marketTitle(market)}</h2>
        </div>
        ${renderCardArt(market)}
      </div>
      <div class="feature-by">${creator(market, viewer, profiles, holding)}</div>
      <div class="clock" data-close-at="${new Date(Date.parse(market.closeAt)).toISOString()}" aria-label="${relativeTime(entry)}">
        ${append(cells.map(([value, label], index) => html`${index ? html`<i aria-hidden="true">:</i>` : empty}
          <span class="clock-cell"><b>${String(value).padStart(2, "0")}</b><small>${label}</small></span>`))}
        <span class="clock-when">${eastern.format(Date.parse(market.closeAt))} ET</span>
      </div>
    </div>
    <div class="feature-grid"><div class="feature-odds">${marketOdds(entry, true)}</div>${slackLink(entry, viewer, workspaceUrl, true) ?? empty}</div>
  </article>`;
}

export function nav(mobile: boolean, openCount: number, active: (typeof tabs)[number][0] | null) {
  return html`<nav class="${mobile ? "tabbar" : "mainnav"}" aria-label="Main">
    ${append(tabs.map(([name, label, path]) => {
      const current = name === active;
      const classes = `${mobile ? "tab" : "nav-a"} ${current ? "is-on" : ""}`;
      const content = html`${mobile ? icon(name) : empty}<span>${label}</span>
        ${name === "markets" && openCount ? html`<b class="${mobile ? "tab-badge" : "nav-badge"}">${openCount}</b>` : empty}`;
      return enabledTabs.has(name)
        ? html`<a href="${path}" class="${classes}" ${current ? html`aria-current="page"` : empty}>${content}</a>`
        : html`<span class="${classes}" aria-disabled="true">${content}</span>`;
    }))}
  </nav>`;
}

function ticker(entries: LobbyMarket[]) {
  // Use a conservative text width and the smallest fixed item width to fill a 2560 px screen.
  const minimumHalfWidth = 2800;
  const characterWidth = 6;
  const fixedItemWidth = 58;
  const rendered = entries.map(({ market, status }) => {
    const odds = market.choices ? ranked(market).slice(0, 3) : outcomes(market);
    const prices = odds.map(({ label, price, color }) => ({ text: `${label} ${oddsPercent(price)}%`, color }));
    const textLength = prices.reduce((length, price) => length + price.text.length, market.question.length);
    const estimatedWidth = fixedItemWidth + characterWidth * textLength;
    const markup = html`<span class="tk">
      ${status === "locked" ? html`<span class="tk-lock">${icon("lock")}</span>` :
        status === "soon" ? html`<span class="tk-soon">${flame}</span>` : html`<i class="tk-dot"></i>`}
      <span class="tk-q">${market.question}</span>
      ${append(prices.map(({ text, color }) => html`<b class="tk-price ${color}">${text}</b>`))}
    </span>`;
    return { markup, estimatedWidth };
  });
  const items = append(rendered.map(({ markup }) => markup));
  const setWidth = rendered.reduce((width, item) => width + item.estimatedWidth, 0);
  const repeatCount = setWidth ? Math.ceil(minimumHalfWidth / setWidth) - 1 : 0;
  const repeatedItems = append(Array.from({ length: repeatCount }, () => items));
  const half = html`${items}
    ${repeatCount ? html`<span aria-hidden="true" class="ticker-repeat">${repeatedItems}</span>` : empty}`;
  return html`<div class="ticker" aria-label="Current odds">
    <span class="ticker-label"><span class="dot"></span>Odds</span>
    <div class="ticker-viewport" tabindex="0">
      ${entries.length ? html`<div class="ticker-track">
        <span class="ticker-items">${half}</span>
        <span aria-hidden="true" class="ticker-dup">${half}</span>
      </div>` : html`<span class="tk">No markets</span>`}
    </div>
  </div>`;
}

export function sitePlayerName(userId: string, name: string) {
  return enabledTabs.has("me") && /^[UW][A-Z0-9]{2,}$/.test(userId)
    ? html`<a href="/players/${userId}">${name}</a>`
    : html`<span>${name}</span>`;
}


export function siteMarketSummary(state: State, now: number, logError: MarketErrorLogger) {
  try {
    return lobbyMarkets(state, now);
  } catch (error) {
    logError("odds ticker", error);
    return [];
  }
}


const promos = html`<div class="promos" aria-label="Credits">
  <div class="promo promo-drop">
    <span class="promo-kicker">${coin}Weekly drop</span>
    <span class="promo-big">+100 credits</span><span class="promo-sub">Every week. On the house.</span>
    <span class="promo-art" aria-hidden="true"><i></i><i></i><i></i></span>
  </div>
  <div class="promo promo-bust">
    <span class="promo-kicker">Bust protection</span><span class="promo-big">Broke? Reset to 500</span>
    <span class="promo-sub">Under 50 credits, once a month</span>
  </div>
</div>`;

export function siteHeader(viewer: string, balance: number, profiles: Profiles, entries: LobbyMarket[],
  active: Parameters<typeof nav>[2]) {
  const wallet = html`${coin}<span class="wallet-n">${number.format(balance)}</span><span class="wallet-u">credits</span>${avatar(viewer, profiles, true)}`;
  return html`
    <header class="top">
      <div class="wrap bar-top">
        <a class="brand" href="/" aria-label="Monyo Markets home">
          <span class="brand-mark" aria-hidden="true"><b>M</b></span>
          <span class="brand-word"><span>MONYO</span><em>MARKETS</em></span>
        </a>
        ${nav(false, entries.filter((entry) => entry.status !== "locked").length, active)}
        ${enabledTabs.has("me") ? html`<a class="wallet" href="/me">${wallet}</a>`
          : html`<span class="wallet">${wallet}</span>`}
      </div>
      ${ticker(entries)}
    </header>`;
}

export const DISMISS_ANNOUNCEMENT_PATH = "/announcement/dismiss";

export function renderLobby(
  state: State, viewer: string, profiles: Profiles, now: number, workspaceUrl: string,
  logError: MarketErrorLogger = (id, error) => console.error("Lobby market render failed", id, error),
  theme?: SiteTheme,
  announcementForm?: { csrf: string; dismissedId?: string },
): string {
  const holdings = new Map(positions(state, viewer, now).map((holding) => [holding.marketId, holding]));
  const candidates = lobbyMarkets(state, now);
  const mostActive = mostActiveMarket(candidates, state.trades, now);
  const cards = candidates.flatMap((entry) => {
    const id = entry.market.id;
    const markup = renderMarket(id, logError,
      () => card(entry, viewer, profiles, holdings.get(id), now, workspaceUrl, id === mostActive));
    return markup ? [{ entry, markup }] : [];
  });
  const entries = cards.map(({ entry }) => entry);
  const open = entries.filter((entry) => entry.status !== "locked");
  const next = open.reduce<LobbyMarket | undefined>((earliest, entry) =>
    !earliest || entry.remaining < earliest.remaining ? entry : earliest, undefined);
  const featured = next && renderMarket(next.market.id, logError,
    () => feature(next, viewer, profiles, holdings.get(next.market.id), workspaceUrl));
  const dropped = candidates.length - cards.length;
  const heroFailed = next && !featured;
  const notice = dropped
    ? heroFailed ? "Some market content couldn't be shown."
      : `${dropped} ${dropped === 1 ? "market" : "markets"} couldn't be shown.`
    : heroFailed ? "Featured market couldn't be shown." : "";
  const locked = entries.length - open.length;
  const counts = { all: entries.length, live: open.length, soon: open.filter((entry) => entry.status === "soon").length, locked };
  const { announcement } = state;
  return document("Markets · Monyo Markets", html`
    ${siteHeader(viewer, getEntry(state.players, viewer)?.balance ?? 1000, profiles, entries, "markets")}
    <main class="wrap main">
      ${announcement && announcementForm && announcement.id !== announcementForm.dismissedId ? html`
        <form class="announcement" method="post" action="${DISMISS_ANNOUNCEMENT_PATH}">
          <span>${announcement.text}</span>
          <input type="hidden" name="csrf" value="${announcementForm.csrf}">
          <input type="hidden" name="id" value="${announcement.id}">
          <button type="submit">Dismiss</button>
        </form>` : empty}
      <section class="lobby-hero ${featured ? "has-feature" : ""}">
        ${featured ?? empty}${promos}
      </section>
      <section class="lobby" aria-labelledby="lobby-heading">
        <div class="sec-head">
          <div><h1 class="h1" id="lobby-heading">Markets</h1>
            <p class="sub"><span class="live-dot"></span>${open.length} live · ${locked} awaiting result</p>
            ${notice ? html`<p class="sub">${notice}</p>` : empty}</div>
          <div class="chips" role="radiogroup" aria-label="Filter markets">
            ${append(filters.map(([name, label]) => html`<label class="chip ${name === "soon" ? "chip-soon" : ""}">
              <input type="radio" name="market-filter" id="filter-${name}" ${name === "all" ? html`checked` : empty}>
              ${label} <b>${counts[name]}</b>
            </label>`))}
          </div>
        </div>
        <div class="board">
          <div class="board-head" aria-hidden="true"><span>Status</span><span>Market</span><span>Odds</span><span>Action</span></div>
          ${append(cards.map(({ markup }) => markup))}
          <p class="board-empty">No markets</p>
        </div>
      </section>
      <form class="sign-out" method="post" action="/auth/logout"><button>Sign out</button></form>
    </main>
    ${nav(true, open.length, "markets")}
    <script src="/site.js" defer></script>`, "p-markets", theme);
}
