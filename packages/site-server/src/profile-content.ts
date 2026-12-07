import {
  avatarDetails, DEFAULT_BANKRUPTCY_THRESHOLD, getEntry, isMarketId, leaderboard, lobbyMarkets, relativeTime, view,
} from "@monyo-markets/contract";
import type { LeaderboardRow, LobbyMarket, MarketView, State } from "@monyo-markets/contract";
import { credits, equityGap, holdings, results, settledPositions } from "@monyo-markets/contract/profile-view";
import type { Holding, Profiles, Settled } from "@monyo-markets/contract/profile-view";
import { html } from "./site-html.ts";

export { htmlString } from "./site-html.ts";

const flame = html`<svg class="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  <path d="M12.6 2.2c.5 3 2.4 4.4 3.9 6.2 1.4 1.6 2.3 3.4 2.3 5.5a6.8 6.8 0 0 1-13.6 0c0-2.9 1.5-4.9 3-6.2.1 1.8.8 3 2.1 3.7-.4-3.6.5-6.7 2.3-9.2z"/>
</svg>`;

const coin = html`<svg class="i i-coin" viewBox="0 0 24 24" aria-hidden="true">
  <circle cx="12" cy="12" r="10.5" fill="#ffc83d" stroke="#c98a00" stroke-width="1.4"/>
  <circle cx="12" cy="12" r="7.4" fill="none" stroke="#d89a00" stroke-width="1.2"/>
  <path d="M8.2 15.6V8.6l3.8 4.3 3.8-4.3v7" fill="none" stroke="#6b4600" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const lock = html`<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;

function marketTitle({ id, question }: MarketView) {
  return isMarketId(id) ? html`<a href="/markets/${id}">${question}</a>` : html`${question}`;
}

function statusPill(status: LobbyMarket["status"]) {
  if (status === "locked") return html`<span class="pill pill-locked">${lock}Awaiting result</span>`;
  if (status === "soon") return html`<span class="pill pill-soon">${flame}Closing soon</span>`;
  return html`<span class="pill pill-live"><span class="dot"></span>Live</span>`;
}

function avatar(id: string, profiles: Profiles, ring = false) {
  const { image, initials, classes } = avatarDetails(id, profiles, ring);
  return image
    ? html`<img class="${classes}" src="${image}" alt="" referrerpolicy="no-referrer">`
    : html`<span class="${classes}" aria-hidden="true">${initials}</span>`;
}

const signedCredits = new Intl.NumberFormat("en-US", { signDisplay: "exceptZero" });
const easternDate = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
export const startingBalance = 1000;
const empty = html``;
const skull = html`<svg class="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  <path fill-rule="evenodd" d="M12 2.5c-4.7 0-8 3.2-8 7.7 0 2.5 1.1 4.3 2.8 5.3v2.6c0 .8.7 1.5 1.5 1.5h.9v1.4h1.6v-1.4h2.4v1.4h1.6v-1.4h.9c.8 0 1.5-.7 1.5-1.5v-2.6c1.7-1 2.8-2.8 2.8-5.3 0-4.5-3.3-7.7-8-7.7zM6.9 11.2a2.1 2.1 0 1 0 4.2 0 2.1 2.1 0 1 0-4.2 0zm6 0a2.1 2.1 0 1 0 4.2 0 2.1 2.1 0 1 0-4.2 0zM12 13.8l-1.2 2.1h2.4z"/>
</svg>`;
type Markup = ReturnType<typeof html>;
type LogError = (id: string, error: unknown) => void;
type OpenMarket = ReturnType<typeof lobbyMarkets>[number];

const append = (items: Markup[]) => items.reduce((before, next) => html`${before}${next}`, empty);
const netClass = (net: number | bigint) => net > 0 ? "pf-pos" : net < 0 ? "pf-neg" : "";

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

function bustMeter(balance: number, idPrefix: string) {
  const bustLine = DEFAULT_BANKRUPTCY_THRESHOLD;
  const max = Math.max(startingBalance, balance);
  const fill = Math.max(0, balance) / max * 1000;
  const mark = bustLine / max * 1000;
  const gap = BigInt(balance) - BigInt(bustLine);
  return html`<div class="bust">
    <div class="bust-top"><span>${skull}Bust line ${bustLine}</span>
      <b class="${netClass(gap)}">${gap < 0 ? `${credits.format(-gap)} below` : `${credits.format(gap)} clear`}</b></div>
    <svg class="bust-bar" viewBox="0 0 1000 18" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="${idPrefix}-bust-fill" gradientUnits="userSpaceOnUse" x2="500">
        <stop offset="0" class="bust-low"/><stop offset=".36" class="bust-mid"/><stop offset="1" class="bust-high"/>
      </linearGradient></defs>
      <rect class="bust-track" y="4" width="1000" height="10" rx="12"/>
      <rect class="bust-fill" fill="url(#${idPrefix}-bust-fill)" y="4" width="${fill}" height="10" rx="12"/>
      <line class="bust-mark" x1="${mark}" x2="${mark}" y1="0" y2="18" vector-effect="non-scaling-stroke"/>
    </svg>
    <div class="bust-scale"><span>0</span><span>${credits.format(max)}</span></div>
  </div>`;
}

function playerCard(state: State, viewer: string, subject: string, profiles: Profiles, board: LeaderboardRow[] | undefined,
  history: Settled[], settled: bigint, idPrefix: string) {
  const own = viewer === subject;
  const player = getEntry(state.players, subject);
  const balance = player?.balance ?? startingBalance;
  const name = profiles.get(subject)?.name ?? subject;
  const rankIndex = board?.findIndex((entry) => entry.userId === subject) ?? -1;
  const row = board?.[rankIndex];
  const ahead = board?.[rankIndex - 1];
  const viewerRow = board?.find((entry) => entry.userId === viewer);
  const comparison = own ? ahead : viewerRow ?? (board && { userId: viewer, equity: startingBalance, bankruptcyCount: 0 });
  const gap = row && comparison ? equityGap(row, comparison,
    own ? profiles.get(comparison.userId)?.name ?? comparison.userId : null) : "";
  const rank = row ? `Rank ${rankIndex + 1} of ${board?.length}` : board ? "Unranked" : "Rank unavailable";
  const bankruptcies = player?.bankruptcyCount ?? 0;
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
    ${own ? bustMeter(balance, idPrefix) : empty}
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

function openPositions(entries: OpenMarket[], byMarket: ReadonlyMap<MarketView, Holding>, idPrefix: string) {
  const rows = [...entries].sort((left, right) => Number(left.status === "locked") - Number(right.status === "locked") ||
    left.remaining - right.remaining).flatMap((entry) => {
    const position = byMarket.get(entry.market);
    if (!position) return [];
    const shares = holdings(position);
    return shares.length ? [openRow(entry, position, shares)] : [];
  });
  return html`<section aria-labelledby="${idPrefix}-open">
    <div class="pf-heading"><h2 id="${idPrefix}-open">Open positions <span class="pf-count">${rows.length}</span></h2></div>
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

// idPrefix keeps ids unique while a hidden page from client navigation stays mounted beside this one.
export function renderProfileContent(state: State, viewer: string, subject: string, profiles: Profiles, now: number,
  idPrefix: string,
  logError: LogError = (id, error) => console.error("Profile data unavailable", id, error),
) {
  const own = viewer === subject;
  const byMarket = new Map<MarketView, Holding>();
  const summaries = Object.values(state.markets).flatMap((market) => {
    try {
      const summary = view(market, now);
      if (own || market.settlement) {
        const position = getEntry(market.positions, subject);
        if (position) byMarket.set(summary, { ...position, choices: summary.choices });
      }
      return [summary];
    } catch (error) {
      logError(market.id, error);
      return [];
    }
  });
  const entries = lobbyMarkets(state, now, summaries);
  const history = settledPositions(summaries, byMarket);
  const settled = history.reduce((net, { position }) => net + BigInt(position.netCredits), 0n);
  let board: LeaderboardRow[] | undefined;
  try {
    board = leaderboard(state);
  } catch (error) {
    logError("leaderboard", error);
  }
  const content = html`
        <div class="pf-side">${playerCard(state, viewer, subject, profiles, board, history, settled, idPrefix)}</div>
        <div class="pf-main">
          ${own ? openPositions(entries, byMarket, idPrefix) : empty}
          <section aria-labelledby="${idPrefix}-history">
            <div class="pf-heading"><h2 id="${idPrefix}-history">History <span class="pf-count">${history.length}</span></h2>
              <span class="pf-total ${netClass(settled)}">${signedCredits.format(settled)} settled</span></div>
            ${history.length ? html`<div class="hlist">${append(history.map(historyRow))}</div>`
              : html`<p class="pf-muted">No settled markets</p>`}
          </section>
        </div>`;
  return { entries, content };
}
