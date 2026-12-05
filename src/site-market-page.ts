import type { SiteTheme } from "@monyo-markets/contract";
import { renderCardArt } from "./site-card-art-render.ts";
import { document, html } from "./site-html.ts";
import { coin, icon } from "./site-lobby-icons.ts";
import {
  append, avatar, eastern, HOUR, isMarketId, lobbyMarkets, marketOdds, nav, number, oddsPercent, outcomes,
  relativeTime, remainingParts, siteHeader, slackLink, statusPill,
} from "./site-lobby.ts";
import type { LobbyMarket } from "./site-lobby.ts";
import { oddsChart } from "./site-market-page-chart.ts";
import type { SiteProfile } from "@monyo-markets/contract";
import { getEntry } from "@monyo-markets/contract";
import type { MarketView, PositionView, State } from "@monyo-markets/contract";
import { positions, view } from "@monyo-markets/contract";

type Profiles = ReadonlyMap<string, SiteProfile>;
const empty = html``;

function countdown(entry: LobbyMarket) {
  const { market, status, remaining } = entry;
  const close = Date.parse(market.closeAt);
  const date = Number.isFinite(close) ? `${eastern.format(close)} ET` : "";
  if (status === "locked") {
    const label = market.status === "resolved" ? "Resolved" : market.status === "voided" ? "Voided"
      : Number.isFinite(remaining) ? relativeTime(entry) : "Closed";
    return html`<span class="mk-closed">${icon("lock")}${label}</span>`;
  }
  if (!date) return empty;
  const { days, hours, minutes } = remainingParts(remaining);
  const cells = [[days, "days"], [hours, "hrs"], [minutes, "min"]] as const;
  return html`<div class="clock ${status === "live" ? "clock-calm" : ""}" data-close-at="${new Date(close).toISOString()}">
    <span class="clock-lead">Closes in</span>
    ${append(cells.map(([value, label], index) => html`${index ? html`<i aria-hidden="true">:</i>` : empty}
      <span class="clock-cell"><b>${String(value).padStart(2, "0")}</b><small>${label}</small></span>`))}
    <span class="clock-when">${date}</span>
  </div>`;
}

function rules(market: MarketView, name: string, profiles: Profiles) {
  const excluded = market.excludedIds;
  return html`<section class="mk-card mk-rules">
    <h2>How it's decided</h2>
    <blockquote class="rule-q">${market.criteria}</blockquote>
    <ul class="rule-list">
      <li>${icon("results")}<span>${name} or an admin resolves the market.</span></li>
      <li>${coin}<span>Each winning share pays 1 credit.</span></li>
    </ul>
    <div class="cant"><h3>${icon("excluded")}Can't bet</h3>
      ${excluded.length ? html`<ul class="cant-list">${append(excluded.map((id) =>
        html`<li>${avatar(id, profiles)}<b>${profiles.get(id)?.name ?? id}</b></li>`))}</ul>`
        : html`<p>No exclusions</p>`}
    </div>
  </section>`;
}

function positionCard(market: MarketView, holding: PositionView | undefined) {
  const held = outcomes(market).flatMap(({ label, color }) => {
    const shares = holding?.shares[label] ?? 0;
    return shares > 0 ? [{ label, color, shares }] : [];
  });
  const netCredits = holding?.netCredits ?? 0;
  const settled = market.status === "resolved" || market.status === "voided";
  const projected = (shares: number) => {
    const net = netCredits + shares;
    return html`<b class="${net < 0 ? "negative" : "positive"}">${net > 0 ? "+" : ""}${number.format(net)}</b>`;
  };
  const single = held.length === 1 ? held[0] : undefined;
  const realized = settled || held.length === 0;
  const netRow = html`<div class="mypos-net">
    <span>${realized ? "Net credits" : netCredits > 0 ? "Net received" : "Net paid"}</span>
    <b>${number.format(realized ? netCredits : Math.abs(netCredits))}</b>
  </div>`;
  return html`<section class="mk-card mypos">
    <div class="mk-card-head"><h2>Your position</h2>
      ${single ? html`<span class="position-side ${single.color}">${single.label}</span>` : empty}
    </div>
    ${held.length ? html`${append(held.map(({ label, color, shares }) => html`
      <div class="mypos-main">
        <div class="mypos-shares ${color}"><b>${number.format(shares)}</b><span>${label} shares</span></div>
        ${settled ? empty : html`<dl>
          ${single ? html`<div><dt>${netCredits > 0 ? "Net received" : "Net paid"}</dt><dd>${number.format(Math.abs(netCredits))}</dd></div>` : empty}
          <div><dt>Pays if ${label} wins</dt><dd class="mypos-pay">${number.format(shares)}</dd></div>
        </dl>`}
      </div>`))}
      ${!settled && single ? html`<div class="mypos-outcomes">
        <div><span>If ${single.label} wins</span>${projected(single.shares)}</div>
        <div><span>If ${market.choices ? "another choice" : single.label === "YES" ? "NO" : "YES"} wins</span>${projected(0)}</div>
      </div>` : netRow}`
      : html`<p>No shares</p>${netCredits ? netRow : empty}`}
  </section>`;
}

function marketStats(market: MarketView) {
  const counts = outcomes(market).map(({ label, color }) => ({ label, color, count: market.outstanding[label] }));
  const total = counts.reduce((sum, { count }) => sum + count, 0);
  const date = Date.parse(market.createdAt);
  const close = Date.parse(market.closeAt);
  return html`<section class="mk-card">
    <div class="mk-card-head"><h2>Shares in play</h2><b>${number.format(total)}</b></div>
    <div class="split2">${append(counts.map(({ label, color, count }) => {
      const percent = total ? Math.round(100 * count / total) : 0;
      return html`<div class="split2-row"><span>${label}</span>
        <svg class="split2-bar" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
          <rect class="odds-fill ${color}" width="${percent}" height="10"/>
        </svg>
        <b>${number.format(count)}</b><span>${percent}%</span></div>`;
    }))}</div>
  </section>
  <section class="mk-card">
    <h2>Details</h2>
    <dl class="mk-details">
      ${Number.isFinite(date) ? html`<div><dt>Created</dt><dd>${eastern.format(date)} ET</dd></div>` : empty}
      ${Number.isFinite(close) ? html`<div><dt>Closes</dt><dd>${eastern.format(close)} ET</dd></div>` : empty}
      <div><dt>Liquidity</dt><dd>${number.format(market.liquidity)}</dd></div>
      <div><dt>Job check</dt><dd>${market.jobDeclaration === "about-my-own-job" ? "About the creator's job" : "Not about a job"}</dd></div>
    </dl>
  </section>`;
}

export function renderMarketPage(
  state: State, id: string, viewer: string, profiles: Profiles, now: number, workspaceUrl: string,
  theme?: SiteTheme,
): string | undefined {
  const stored = isMarketId(id) ? getEntry(state.markets, id) : undefined;
  if (!stored || stored.id !== id) return undefined;
  const market = view(stored, now);
  const remaining = Date.parse(market.closeAt) - now;
  const status = market.status !== "open" ? "locked" : remaining < 72 * HOUR ? "soon" : "live";
  const entry = { market, status, created: Date.parse(market.createdAt), remaining, earlyClosed: stored.earlyClosed } satisfies LobbyMarket;
  const name = profiles.get(market.creatorId)?.name ?? market.creatorId;
  const holding = positions({ ...state, markets: { [id]: stored } }, viewer, now)[0];
  const entries = lobbyMarkets(state, now);
  const openCount = entries.filter(({ status }) => status !== "locked").length;
  const link = slackLink(entry, viewer, workspaceUrl, true);
  const action = link ? html`<div class="mk-action">
    ${link}<p>Opens the market post in Slack</p>
  </div>` : empty;
  const stats = marketStats(market);
  const result = market.settlement?.status === "resolved" ? html`<span class="pill pill-locked">${market.settlement.winner} won</span>`
    : market.settlement?.status === "voided" ? html`<span class="pill pill-locked">Voided</span>` : statusPill(status);

  return document(`${market.question} · Monyo Markets`, html`
    ${siteHeader(viewer, getEntry(state.players, viewer)?.balance ?? 1000, profiles, entries, "markets")}
    <main class="wrap main mk-layout">
      <div class="crumbs"><a class="mk-back" href="/">‹ Markets</a>${result}</div>
      <section class="mk-hero">
        <div class="market-sleeve">
          <h1 class="mk-q">${market.question}</h1>
          ${renderCardArt(market)}
        </div>
        <div class="mk-meta">
          <div class="mk-creator">${avatar(market.creatorId, profiles)}
            <span><small>Created by</small><b>${name}</b></span>
          </div>
          ${countdown(entry)}
        </div>
        ${market.status === "voided" ? html`<div class="mk-void">
          <strong>Voided</strong><p>All trades reversed</p>
        </div>` : html`<div class="bigodds ${status === "locked" ? "is-final" : ""}">
          ${marketOdds(entry, true)}
          ${market.choices ? empty : html`<p class="crowd">Crowd says <b>${oddsPercent(market.priceBasisPoints.YES)}% YES</b></p>`}
        </div>`}
      </section>
      <aside class="mk-rail">
        ${action}
        ${positionCard(market, holding)}
        <div class="mk-desktop-stats">${stats}</div>
      </aside>
      <div class="mk-story">
        ${rules(market, name, profiles)}
        ${oddsChart(market, state.trades)}
        <div class="mk-mobile-stats">${stats}</div>
      </div>
    </main>
    ${nav(true, openCount, "markets")}
    <script src="/site.js" defer></script>`, "p-markets p-market", theme);
}
