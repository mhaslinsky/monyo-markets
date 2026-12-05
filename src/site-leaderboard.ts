import type { SiteTheme } from "@monyo-markets/contract";
import { document, html } from "./site-html.ts";
import { avatar, siteHeader, siteMarketSummary, nav, sitePlayerName } from "./site-lobby.ts";
import { coin, flame } from "./site-lobby-icons.ts";
import type { SiteProfile } from "@monyo-markets/contract";
import type { LeaderboardRow, State } from "@monyo-markets/contract";
import { leaderboard } from "@monyo-markets/contract";

type Profiles = ReadonlyMap<string, SiteProfile>;
type Markup = ReturnType<typeof html>;
type LogError = (id: string, error: unknown) => void;
type PlayerStanding = LeaderboardRow & { name: string; balance: number; rank: number };
type PlayerBalance = Pick<PlayerStanding, "userId" | "name" | "balance" | "bankruptcyCount">;

const bustLine = 50;
const number = new Intl.NumberFormat("en-US");
const empty = html``;
const join = (items: Markup[]) => items.reduce((before, after) => html`${before}${after}`, empty);
const crown = html`<svg class="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  <path d="M3 7.5 7.6 11 12 4.5l4.4 6.5L21 7.5l-1.8 11H4.8z"/><rect x="4.8" y="19.5" width="14.4" height="2" rx="1"/>
</svg>`;
const gavel = html`<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path class="lb-gavel-arm" d="m13.5 4.5 6 6M10.5 7.5l6 6M12 6l6 6M14.5 9.5 5 19"/>
  <path d="M3.5 20.5h8"/>
</svg>`;
const skull = html`<svg class="i i-skull" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  <path fill-rule="evenodd" d="M12 2.5c-4.7 0-8 3.2-8 7.7 0 2.5 1.1 4.3 2.8 5.3v2.6c0 .8.7 1.5 1.5 1.5h.9v1.4h1.6v-1.4h2.4v1.4h1.6v-1.4h.9c.8 0 1.5-.7 1.5-1.5v-2.6c1.7-1 2.8-2.8 2.8-5.3 0-4.5-3.3-7.7-8-7.7zM6.9 11.2a2.1 2.1 0 1 0 4.2 0 2.1 2.1 0 1 0-4.2 0zm6 0a2.1 2.1 0 1 0 4.2 0 2.1 2.1 0 1 0-4.2 0zM12 13.8l-1.2 2.1h2.4z"/>
</svg>`;

function standings(state: State, logError: LogError): LeaderboardRow[] {
  try {
    return leaderboard(state);
  } catch {
    return Object.entries(state.players).flatMap(([userId, player]) => {
      try {
        return leaderboard({ ...state, players: { [userId]: player } });
      } catch (error) {
        logError(userId, error);
        return [];
      }
    }).sort((left, right) => right.equity - left.equity || (left.userId < right.userId ? -1 : 1));
  }
}

function resetChip(count: number) {
  if (!count) return empty;
  const label = count === 1 ? "Busted" : count === 2 ? "Repeat offender" : "Frequent filer";
  return html`<span class="bust-chip"><span class="lb-skulls">${join(Array.from({ length: Math.min(count, 3) }, () => skull))}</span>
    ×${number.format(count)}<em>${label}</em></span>`;
}

function underLine(player: PlayerBalance) {
  return player.balance < bustLine;
}

function bustFlag(player: PlayerBalance) {
  return underLine(player) ? html`<span class="pill lb-bust-flag">${flame}Under ${bustLine}</span>` : empty;
}

function equityGap(higher: PlayerStanding, lower: PlayerStanding) {
  return number.format(BigInt(higher.equity) - BigInt(lower.equity));
}

function podium(player: PlayerStanding, rows: PlayerStanding[], viewer: string, profiles: Profiles) {
  const neighbor = player.rank === 1 ? rows[1] : rows[player.rank - 2];
  const self = player.userId === viewer;
  const gap = neighbor && (player.equity === neighbor.equity ? "Tied" : player.rank === 1
    ? `Leads by ${equityGap(player, neighbor)}` : `${equityGap(neighbor, player)} back`);
  return html`<div class="pod pod-${player.rank}${self ? " is-me" : ""}" role="listitem">
    ${player.rank === 1 ? html`<span class="pod-crown">${crown}</span>` : empty}
    <span class="pod-av">${avatar(player.userId, profiles)}</span>
    <span class="pod-name">${sitePlayerName(player.userId, player.name)}${self ? html` <span class="pill lb-you">You</span>` : empty}</span>
    <span class="pod-eq">${number.format(player.equity)}</span>
    ${gap ? html`<span class="pod-sub">${gap}</span>` : empty}
    ${resetChip(player.bankruptcyCount)}${bustFlag(player)}
    <span class="pod-step"><b>${player.rank}</b></span>
  </div>`;
}

function rankingRow(player: PlayerStanding, previous: PlayerStanding, viewer: string, profiles: Profiles) {
  const self = player.userId === viewer;
  const gap = equityGap(previous, player);
  const firstName = previous.name.trim().split(/\s+/)[0];
  const caption = previous.equity === player.equity ? "Tied"
    : self ? `${gap} to tie ${firstName}` : `${gap} back`;
  return html`<div class="lrow${self ? " is-me" : ""}" role="listitem">
    <span class="lrow-rank">${player.rank}</span>
    ${avatar(player.userId, profiles)}
    <span class="lrow-mid">
      <span class="lrow-name">${sitePlayerName(player.userId, player.name)}${self ? html`<span class="pill lb-you">You</span>` : empty}</span>
      <span class="lrow-meta">${self ? html`<span class="lrow-bal">${coin}${number.format(player.balance)}</span>` : empty}
        ${resetChip(player.bankruptcyCount)}${bustFlag(player)}</span>
    </span>
    <span class="lrow-r"><b class="lrow-eq">${number.format(player.equity)}</b>
      <small>${caption}</small></span>
  </div>`;
}

function court(players: PlayerBalance[], profiles: Profiles) {
  const resetters = players.filter((player) => player.bankruptcyCount > 0).sort((left, right) =>
    right.bankruptcyCount - left.bankruptcyCount || left.userId.localeCompare(right.userId));
  const resets = resetters.reduce((total, player) => total + BigInt(player.bankruptcyCount), 0n);
  return html`<aside class="lb-rail">
    <section class="court" aria-labelledby="court-h">
      <div class="court-top">
        <h2 id="court-h" class="lb-court-title">${gavel}Bankruptcy Court</h2>
        <span class="court-n"><b>${number.format(resets)}</b> ${resets === 1n ? "reset" : "resets"}, office-wide</span>
      </div>
      ${resetters.length ? html`<ol class="lb-reset-list">${join(resetters.map((player) => html`<li>
        <span class="lb-reset-player">${avatar(player.userId, profiles)}<span>${player.name}</span></span>
        <progress class="lb-reset-bar" aria-hidden="true" max="${resetters[0].bankruptcyCount}" value="${player.bankruptcyCount}"></progress>
        <b>×${number.format(player.bankruptcyCount)}</b>
      </li>`))}</ol>` : empty}
      ${join(players.filter(underLine).map(({ name }) => html`<p class="lb-brink">${flame}
        <span><b>${name}</b> <span class="pill lb-bust-flag">Under ${bustLine}</span></span></p>`))}
      <p class="court-note">Rank is based on equity.</p>
    </section>
  </aside>`;
}

export function renderLeaderboard(
  state: State, viewer: string, profiles: Profiles, now: number,
  logError: LogError = (id, error) => console.error("Leaderboard render failed", id, error),
  theme?: SiteTheme,
): string {
  const players = new Map(Object.entries(state.players).map(([userId, { balance, bankruptcyCount }]) =>
    [userId, { userId, name: profiles.get(userId)?.name ?? userId, balance, bankruptcyCount }]));
  const rows = standings(state, logError).map((row, index): PlayerStanding => ({
    ...players.get(row.userId)!, ...row, rank: index + 1,
  }));
  const unranked = players.size - rows.length;
  const markets = siteMarketSummary(state, now, logError);
  const openCount = markets.filter(({ status }) => status !== "locked").length;
  const ranked = rows.slice(3);
  return document("Leaderboard · Monyo Markets", html`
    ${siteHeader(viewer, players.get(viewer)?.balance ?? 1000, profiles, markets, "leaderboard")}
    <main class="wrap main">
      <header class="lb-head">
        <span class="lb-kicker">${crown}Standings</span>
        <h1 class="h1">Leaderboard</h1>
        <p class="sub">${number.format(players.size)} ${players.size === 1 ? "player" : "players"} · Equity includes open positions</p>
        ${unranked ? html`<p class="sub">${unranked} ${unranked === 1 ? "player" : "players"} couldn't be ranked.</p>` : empty}
      </header>
      <div class="lb-layout">
        <div>
          ${rows.length ? html`<div class="podium" role="list" aria-label="Top players">${join(rows.slice(0, 3)
            .map((player) => podium(player, rows, viewer, profiles)))}</div>` : html`<p class="sub">${unranked ? "No ranks available" : "No players yet"}</p>`}
          ${ranked.length ? html`<div class="lb-list">
            <div class="lb-cols" aria-hidden="true"><span>#</span><span>Player</span><span>Equity</span></div>
            <div class="lb-rows" role="list" aria-label="Remaining standings">${join(ranked.map((player) =>
              rankingRow(player, rows[player.rank - 2], viewer, profiles)))}</div>
          </div>` : empty}
        </div>
        ${court([...players.values()], profiles)}
      </div>
      <form class="sign-out" method="post" action="/auth/logout"><button>Sign out</button></form>
    </main>
    ${nav(true, openCount, "leaderboard")}`, "p-markets p-leaderboard", theme);
}
