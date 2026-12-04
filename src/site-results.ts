import { document, html } from "./site-html.ts";
import { avatar, favoriteOutcome, lobbyMarkets, marketTitle, nav, oddsPercent, renderMarket, siteHeader } from "./site-lobby.ts";
import { coin, icon } from "./site-lobby-icons.ts";
import type { SiteProfile } from "./site-profiles.ts";
import { getEntry, isChoiceList } from "./state.ts";
import type { Market, MarketView, State } from "./state.ts";
import { positions, view } from "./views.ts";

type Markup = ReturnType<typeof html>;
type Profiles = ReadonlyMap<string, SiteProfile>;
type ViewerResult = { kind: "win" | "loss" | "even" | "void" | "none"; net: number };
type Odds = { label: string; price: number; color: string };
type Result = {
  market: MarketView;
  settledAt: number;
  kind: "bin" | "choice" | "void";
  odds: Odds[];
  winner?: Odds;
  badge?: "favorite" | "upset";
  paid: number;
  viewer: ViewerResult;
};

const empty = html``;
const append = (parts: Markup[]) => parts.reduce((before, next) => html`${before}${next}`, empty);
const number = new Intl.NumberFormat("en-US");
const signed = new Intl.NumberFormat("en-US", { signDisplay: "exceptZero" });
const eastern = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
const check = html`<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M5 12.5 9.5 17 19 7.5"/></svg>`;
const refund = html`<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4 3.5V8h4.5"/></svg>`;
const bolt = html`<svg class="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.5 2 4 14h6.5L9.5 22 20 9.5h-6.5z"/></svg>`;
const crown = html`<svg class="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 7.5 7.6 11 12 4.5l4.4 6.5L21 7.5l-1.8 11H4.8z"/><rect x="4.8" y="19.5" width="14.4" height="2" rx="1"/></svg>`;
const filters = [["all", "All"], ["bin", "Yes/No"], ["choice", "Multiple choice"], ["void", "Void"]] as const;

function timestamp(value: string | undefined) {
  const parsed = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : -Infinity;
}

function viewerResult(state: State, raw: Market, viewer: string, now: number): ViewerResult {
  const holding = positions({ ...state, markets: { [raw.id]: raw } }, viewer, now)[0];
  if (!holding) return { kind: "none", net: 0 };
  if (raw.settlement?.status === "voided") return { kind: "void", net: 0 };
  const net = holding.netCredits;
  if (!Number.isSafeInteger(net)) throw new Error("Invalid viewer credits");
  return { kind: net > 0 ? "win" : net < 0 ? "loss" : "even", net };
}

function resultFor(state: State, raw: Market, market: MarketView, viewer: string, now: number): Result {
  const settlement = market.settlement;
  if (!settlement) throw new Error("Missing settlement");
  const labels = market.choices ?? ["YES", "NO"];
  const odds = settlement.status === "voided" ? [] : labels.map((label, index) => {
    const price = getEntry(market.priceBasisPoints, label);
    if (price === undefined || !Number.isInteger(price) || price < 0 || price > 10_000) {
      throw new Error("Invalid closing price");
    }
    return { label, price, color: market.choices ? `choice-${index + 1}` : label === "YES" ? "res-yes" : "res-no" };
  });
  if (odds.length && odds.reduce((total, item) => total + item.price, 0) !== 10_000) throw new Error("Invalid closing prices");
  const winner = settlement.status === "resolved" ? odds.find(({ label }) => label === settlement.winner) : undefined;
  if (!winner && settlement.status !== "voided") throw new Error("Invalid winning outcome");
  const paid = winner ? getEntry(market.outstanding, winner.label) : 0;
  if (paid === undefined || !Number.isSafeInteger(paid) || paid < 0) throw new Error("Invalid credits paid");
  const favorite = favoriteOutcome(market, [...odds].sort((left, right) => right.price - left.price));
  const upset = winner && odds.some(({ label, price }) =>
    price > winner.price && market.outstanding[label] > market.outstanding[winner.label]);
  const badge = upset ? "upset" : winner && favorite === winner.label ? "favorite" : undefined;
  return {
    market, settledAt: timestamp(settlement.settledAt), kind: winner ? market.choices ? "choice" : "bin" : "void",
    odds, winner, badge, paid,
    viewer: viewerResult(state, raw, viewer, now),
  };
}

function renderViewer({ kind, net }: ViewerResult) {
  if (kind === "void") return html`<div class="you-res you-void"><span>${refund}Your trades were reversed</span></div>`;
  if (kind === "none") return html`<div class="you-res you-void">You didn’t trade</div>`;
  if (kind === "even") return html`<div class="you-res you-void">You broke even</div>`;
  const label = kind === "win" ? html`${icon("results")}You won` : html`You lost`;
  const amount = kind === "win" ? signed.format(net) : number.format(-net);
  return html`<div class="you-res you-${kind}"><span>${label}</span><b>${amount}</b></div>`;
}

function renderOdds({ market, odds, winner }: Result) {
  if (!winner) return html`<div class="void-box">
    <span class="void-stamp">VOID</span><p>All trades reversed</p>
  </div>`;
  const ranked = [winner, ...odds.filter((item) => item !== winner).sort((left, right) => right.price - left.price)];
  if (market.choices) return html`<div class="res-choices">
    ${append(ranked.map((item) => html`<div class="rc-row ${item.color} ${item === winner ? "rc-win" : ""}">
      ${item === winner ? html`<span class="rc-crown">${crown}</span>` : html`<span class="ch-dot"></span>`}
      <span class="rc-label">${item.label}</span>${item === winner ? html`<span class="rc-tag">Winner</span>` : empty}
      <span class="rc-px">${oddsPercent(item.price)}%</span>
    </div>`))}
    <span class="rc-note">Odds at close</span>
  </div>`;
  return html`<div class="res-odds">
    ${append(ranked.map((item) => html`<div class="res-tile ${item === winner ? "res-win" : "res-lose"} ${item.color}">
      ${item === winner ? html`<span class="res-ribbon">${crown}Winner</span>` : empty}
      <span class="res-side">${item.label}</span><span class="res-px">${oddsPercent(item.price)}<small>%</small></span>
      <span class="res-mult">at close</span>
    </div>`))}
  </div>`;
}

function renderCard(result: Result, profiles: Profiles, featured: boolean) {
  const { market, kind, winner, paid, viewer, settledAt } = result;
  const creator = profiles.get(market.creatorId)?.name ?? market.creatorId;
  const closed = Number.isFinite(settledAt) ? html`<span class="res-when">Settled ${eastern.format(settledAt)}</span>` : empty;
  const badge = !result.badge ? empty : result.badge === "favorite"
    ? html`<span class="pill pill-fav">Favorite won</span>`
    : html`<span class="pill pill-upset">${bolt}Upset</span>`;
  const final = winner ? html`<span class="pill pill-final">${check}Final</span>
    ${badge}`
    : html`<span class="pill pill-void">${refund}Void</span>`;
  return html`<article class="res ${winner ? "is-won" : "is-void"}${featured ? " res-featured" : ""}" data-w="${kind}">
    ${featured && winner ? html`<span class="confetti" aria-hidden="true"></span>` : empty}
    <div class="res-top">${final}${closed}</div>
    <h2 class="res-q">${marketTitle(market)}</h2>
    <div class="res-by">${avatar(market.creatorId, profiles)}<span>by ${creator}</span>
      ${market.choices ? html`<span class="chip-kind">Multiple choice</span>` : empty}
    </div>
    ${winner ? html`<div class="stamp">${icon("results")}${winner.label} wins</div>` : empty}
    ${renderOdds(result)}
    ${winner ? html`<p class="res-paid">${coin}<span>Paid out <b>${number.format(paid)}</b> credits to ${winner.label} holders</span></p>` : empty}
    ${renderViewer(viewer)}
  </article>`;
}

function recap(results: Result[]) {
  const counts = { win: 0, loss: 0, even: 0, void: 0, none: 0 };
  let net = 0;
  for (const { viewer } of results) {
    counts[viewer.kind]++;
    net += viewer.net;
  }
  return html`<div class="recap" aria-label="Your results">
    <span class="recap-l">Your results</span>
    <b class="recap-net ${net < 0 ? "res-neg" : net > 0 ? "res-pos" : ""}">${signed.format(net)}</b>
    <span class="recap-rec">
      <i class="fw" aria-label="Wins">W</i>${counts.win}
      <i class="fl" aria-label="Losses">L</i>${counts.loss}
      <i class="fv" aria-label="Voids">V</i>${counts.void}
    </span>
  </div>`;
}

export function renderResults(
  state: State, viewer: string, profiles: Profiles, now: number,
  logError: (id: string, error: unknown) => void = (id, error) => console.error("Result render failed", id, error),
): string {
  const views: MarketView[] = [];
  const results: Result[] = [];
  let dropped = 0;
  for (const [id, raw] of Object.entries(state.markets)) {
    try {
      if (typeof raw.question !== "string" || typeof raw.id !== "string" ||
          (raw.choices !== undefined && !isChoiceList(raw.choices))) {
        throw new Error("Invalid market text");
      }
      const market = view(raw, now);
      if (market.settlement) results.push(resultFor(state, raw, market, viewer, now));
      else views.push(market);
    } catch (error) {
      dropped++;
      logError(id, error);
    }
  }
  results.sort((left, right) =>
    right.settledAt - left.settledAt || timestamp(right.market.createdAt) - timestamp(left.market.createdAt));
  const cards = results.flatMap((result, index) => {
    const markup = renderMarket(result.market.id, logError, () => renderCard(result, profiles, index === 0));
    return markup ? [{ result, markup }] : [];
  });
  dropped += results.length - cards.length;
  const shown = cards.map(({ result }) => result);
  const voided = shown.filter(({ kind }) => kind === "void").length;
  const entries = lobbyMarkets(state, now, views);
  const openCount = entries.filter(({ status }) => status !== "locked").length;
  return document("Results · Monyo Markets", html`
    ${siteHeader(viewer, getEntry(state.players, viewer)?.balance ?? 1000, profiles, entries, "results")}
    <main class="wrap main">
      <section class="res-head" aria-labelledby="results-heading">
        <div class="res-title">
          <span class="kicker">${icon("results")}Final scores</span>
          <h1 class="h1" id="results-heading">Results</h1>
          <p class="sub">${shown.length} settled · ${shown.length - voided} decided, ${voided} void</p>
          ${dropped ? html`<p class="sub">Some results couldn't be shown</p>` : empty}
        </div>
        ${recap(shown)}
      </section>
      ${shown.length ? html`<div class="chips chips-res" role="radiogroup" aria-label="Filter results">
        ${append(filters.map(([kind, label]) => html`<label class="chip">
          <input type="radio" name="result-filter" id="result-${kind}" ${kind === "all" ? html`checked` : empty}>
          ${label} <b>${kind === "all" ? shown.length : shown.filter((result) => result.kind === kind).length}</b>
        </label>`))}
      </div>
      <div class="res-grid">${append(cards.map(({ markup }) => markup))}
        <p class="res-empty">No matching results</p>
      </div>` : html`<p class="res-empty">No results yet</p>`}
    </main>
    ${nav(true, openCount, "results")}`, "p-markets p-results");
}
