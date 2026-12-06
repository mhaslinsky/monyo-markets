import type { SiteTheme } from "@monyo-markets/contract";
import { document, html } from "./site-html.ts";
import { coin } from "./site-lobby-icons.ts";
import { avatar, marketTitle, nav, relativeTime, siteHeader, statusPill } from "./site-lobby.ts";
import { getEntry } from "@monyo-markets/contract";
import type { LeaderboardRow, MarketView, State } from "@monyo-markets/contract";
import {
  bustMeterValues, credits, easternDate, holdings, netClass, openPositionRows, playerCardValues, profileView,
  results, signedCredits, startingBalance,
} from "@monyo-markets/contract/profile-view";
import type { Holding, LogError, OpenMarket, Profiles, Settled } from "@monyo-markets/contract/profile-view";

const empty = html``;
const skull = html`<svg class="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  <path fill-rule="evenodd" d="M12 2.5c-4.7 0-8 3.2-8 7.7 0 2.5 1.1 4.3 2.8 5.3v2.6c0 .8.7 1.5 1.5 1.5h.9v1.4h1.6v-1.4h2.4v1.4h1.6v-1.4h.9c.8 0 1.5-.7 1.5-1.5v-2.6c1.7-1 2.8-2.8 2.8-5.3 0-4.5-3.3-7.7-8-7.7zM6.9 11.2a2.1 2.1 0 1 0 4.2 0 2.1 2.1 0 1 0-4.2 0zm6 0a2.1 2.1 0 1 0 4.2 0 2.1 2.1 0 1 0-4.2 0zM12 13.8l-1.2 2.1h2.4z"/>
</svg>`;
type Markup = ReturnType<typeof html>;
const append = (items: Markup[]) => items.reduce((before, next) => html`${before}${next}`, empty);

function shareList(shares: ReturnType<typeof holdings>) {
  return append(shares.map(({ label, count, color }, index) =>
    html`${index ? " + " : ""}<span class="${color}">${credits.format(count)} ${label}</span>`));
}

function formGuide(history: Settled[]) {
  const recent = history.slice(0, 4);
  if (!recent.length) return html`<p class="form pf-muted">No settled positions</p>`;
  const count = (result: keyof typeof results) => recent.filter((item) => item.result === result).length;
  const even = count("even");
  return html`<div class="form">
    <span class="form-l">Last ${recent.length}</span>
    <span class="form-dots">${append(recent.map(({ result }) =>
      html`<span class="fm-${result}" aria-label="${results[result].title}" title="${results[result].title}">${results[result].form}</span>`))}</span>
    <span class="form-rec">${count("won")}W · ${count("lost")}L · ${count("void")} void${even ? ` · ${even} even` : ""}</span>
  </div>`;
}

function bustMeter(balance: number) {
  const { bustLine, max, fill, mark, gap } = bustMeterValues(balance);
  return html`<div class="bust">
    <div class="bust-top"><span>${skull}Bust line ${bustLine}</span>
      <b class="${netClass(gap)}">${gap < 0 ? `${credits.format(-gap)} below` : `${credits.format(gap)} clear`}</b></div>
    <svg class="bust-bar" viewBox="0 0 1000 18" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="bust-fill" gradientUnits="userSpaceOnUse" x2="500">
        <stop offset="0" class="bust-low"/><stop offset=".36" class="bust-mid"/><stop offset="1" class="bust-high"/>
      </linearGradient></defs>
      <rect class="bust-track" y="4" width="1000" height="10" rx="12"/>
      <rect class="bust-fill" y="4" width="${fill}" height="10" rx="12"/>
      <line class="bust-mark" x1="${mark}" x2="${mark}" y1="0" y2="18" vector-effect="non-scaling-stroke"/>
    </svg>
    <div class="bust-scale"><span>0</span><span>${credits.format(max)}</span></div>
  </div>`;
}

function playerCard(state: State, viewer: string, subject: string, profiles: Profiles, board: LeaderboardRow[] | undefined,
  history: Settled[], settled: bigint) {
  const { own, balance, name, rankIndex, row, gap, rank, bankruptcies } = playerCardValues(state, viewer, subject, profiles, board);
  return html`<section class="pcard">
    <div class="pcard-id"><span class="pcard-av">${avatar(subject, profiles, own)}
      ${row ? html`<b class="rank-badge">#${rankIndex + 1}</b>` : empty}</span>
      <div>${own ? html`<span class="pill pf-you">You</span>` : empty}
        <h1 class="pcard-name">${name}</h1><p class="pcard-rank">${rank}${gap ? ` · ${gap}` : ""}</p></div>
    </div>
    <dl class="pf-stats${own ? "" : " pf-stats-public"}">
      ${own ? html`
        <div class="pf-stat pf-stat-gold"><dt>Stored balance</dt><dd>${coin}${credits.format(balance)}</dd></div>
      ` : empty}
      <div class="pf-stat"><dt>Equity</dt><dd>${board ? credits.format(row?.equity ?? startingBalance) : "Unavailable"}</dd></div>
      <div class="pf-stat"><dt>Settled net</dt><dd class="${netClass(settled)}">${signedCredits.format(settled)}</dd></div>
      <div class="pf-stat"><dt>Bankruptcies</dt><dd>${credits.format(bankruptcies)}
        ${bankruptcies === 0 ? html`<span class="pf-clean">Clean record</span>` : empty}</dd></div>
    </dl>
    ${own ? html`<p class="pf-muted">Weekly credits apply at your next Slack action.</p>` : empty}
    ${formGuide(history)}
    ${own ? bustMeter(balance) : empty}
  </section>`;
}

function openRow(entry: OpenMarket, position: Holding, shares: ReturnType<typeof holdings>) {
  return html`<article class="prow is-${entry.status}">
    <div class="prow-top">${statusPill(entry.status)}<span class="prow-when">${relativeTime(entry)}</span></div>
    <h3 class="prow-q">${marketTitle(entry.market)}</h3>
    ${append(shares.map((holding) => {
      const net = BigInt(holding.count) + BigInt(position.netCredits);
      return html`<dl class="prow-stats">
        <div class="prow-cell"><dt>Holding</dt><dd>${shareList([holding])}</dd></div>
        <div class="prow-cell"><dt>${position.netCredits > 0 ? "Received" : "Paid"}</dt>
          <dd>${credits.format(Math.abs(position.netCredits))}</dd></div>
        <div class="prow-cell"><dt>If ${holding.label} wins</dt><dd class="pf-gold">${credits.format(holding.count)}</dd></div>
        <div class="prow-cell"><dt>Net if won</dt><dd class="${netClass(net)}">${signedCredits.format(net)}</dd></div>
      </dl>`;
    }))}
  </article>`;
}

function openPositions(entries: OpenMarket[], byMarket: ReadonlyMap<MarketView, Holding>) {
  const rows = openPositionRows(entries, byMarket).map(({ entry, position, shares }) => openRow(entry, position, shares));
  return html`<section aria-labelledby="profile-open">
    <div class="pf-heading"><h2 id="profile-open">Open positions <span class="pf-count">${rows.length}</span></h2></div>
    ${rows.length ? html`<div class="plist">${append(rows)}</div>` : html`<p class="pf-muted">No open positions</p>`}
  </section>`;
}

function historyRow({ market, position, result, date }: Settled) {
  const shares = holdings(position);
  const outcome = market.settlement?.status === "resolved" ? `${market.settlement.winner} won` : "Trades reversed";
  return html`<article class="hrow is-${result}">
    <span class="hrow-badge">${results[result].label}</span>
    <div class="hrow-mid"><h3 class="hrow-q">${marketTitle(market)}</h3>
      <div class="hrow-meta">${shares.length ? html`${shareList(shares)} · ` : empty}${outcome}
        ${Number.isFinite(date) ? ` · ${easternDate.format(date)}` : ""}</div></div>
    <b class="hrow-net ${netClass(position.netCredits)}">${signedCredits.format(position.netCredits)}</b>
  </article>`;
}

export function renderProfile(state: State, viewer: string, subject: string, profiles: Profiles, now: number,
  logError: LogError = (id, error) => console.error("Profile data unavailable", id, error),
  theme?: SiteTheme,
): string {
  const own = viewer === subject;
  const active = own ? "me" : null;
  const { byMarket, entries, history, settled, board } = profileView(state, subject, own, now, logError);
  const name = profiles.get(subject)?.name ?? subject;
  return document(`${own ? "Me" : name} · Monyo Markets`, html`
    ${siteHeader(viewer, getEntry(state.players, viewer)?.balance ?? startingBalance, profiles, entries, active)}
    <main class="wrap main">
      <div class="pf-layout">
        <div class="pf-side">${playerCard(state, viewer, subject, profiles, board, history, settled)}</div>
        <div class="pf-main">
          ${own ? openPositions(entries, byMarket) : empty}
          <section aria-labelledby="profile-history">
            <div class="pf-heading"><h2 id="profile-history">History <span class="pf-count">${history.length}</span></h2>
              <span class="pf-total ${netClass(settled)}">${signedCredits.format(settled)} settled</span></div>
            ${history.length ? html`<div class="hlist">${append(history.map(historyRow))}</div>`
              : html`<p class="pf-muted">No settled markets</p>`}
          </section>
        </div>
      </div>
    </main>
    ${nav(true, entries.filter((entry) => entry.status !== "locked").length, active)}`, "p-profile", theme);
}
