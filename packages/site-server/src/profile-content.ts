import {
  allowancePeriodStart, bankruptcyEligibility, DEFAULT_ALLOWANCE_AMOUNT, DEFAULT_ALLOWANCE_CEILING, DEFAULT_ALLOWANCE_PERIOD,
  DEFAULT_BANKRUPTCY_RESET, DEFAULT_BANKRUPTCY_THRESHOLD, DEFAULT_BUY_FEE_BASIS_POINTS, dueAllowanceGrant, getEntry, isMarketId, leaderboard, lobbyMarkets, relativeTime, view,
} from "@monyo-markets/contract";
import type { LeaderboardRow, LobbyMarket, MarketView, PlayerDisplay, ResolvePlayer, State } from "@monyo-markets/contract";
import { playerFrameClass, playerLinkClass, playerNameClass, playerWithAvatarClass } from "@monyo-markets/contract/player-display";
import { credits, equityGap, holdings, results, settledPositions } from "@monyo-markets/contract/profile-view";
import type { Holding, Settled } from "@monyo-markets/contract/profile-view";
import { BANKRUPTCY_PATH } from "./bankruptcy-route.ts";
import type { BankruptcyPanel } from "./bankruptcy-route.ts";
import { html } from "./site-html.ts";

export { htmlString } from "./site-html.ts";

const hasBuyFee = DEFAULT_BUY_FEE_BASIS_POINTS > 0;

export const glossary = {
  credits: { label: "Credits", explanation: `Play money. Get up to ${DEFAULT_ALLOWANCE_AMOUNT} a week, until you have ${DEFAULT_ALLOWANCE_CEILING.toLocaleString("en-US")}.` },
  shares: { label: "Shares", explanation: "A share is a ticket on one answer. It pays 1 credit if that answer wins and 0 if it loses." },
  price: { label: "Price / odds", explanation: "What one share costs, shown as a percent. 73% means a YES share costs about 0.73 credits, and the crowd thinks YES is likely." },
  payout: { label: "Payout", explanation: hasBuyFee
    ? "“Pays 1.37x” means about 1.37 credits back per credit for shares at today’s price if you win. The fee is extra. Your quote shows exactly how many shares you’ll get."
    : "“Pays 1.37x” means about 1.37 credits back per credit spent at today’s price if you win. Your quote shows exactly how many shares you’ll get." },
  spread: { label: "The spread", explanation: "Buys round up and sells round down to whole credits. Selling straight back costs about 1 credit"
    + (hasBuyFee ? " plus the buy fee." : ".") },
  bankruptcy: { label: "Bankruptcy", explanation: "You can reset to 500 once a month if you have under 50 credits and hold no shares in markets still waiting for a result. It adds a skull on the leaderboard." },
  closes: { label: "Market closes", explanation: "Trading stops at the close. Then the market waits for its result." },
  settled: { label: "Settled / voided", explanation: "Settled: winning shares pay. Voided: an admin cancels the market and every trade is undone."
    + (hasBuyFee ? " Results are after fees." : "") },
} as const;
export type GlossaryTerm = keyof typeof glossary;

export function termInfo(term: GlossaryTerm, id: string) {
  const { label, explanation } = glossary[term];
  return html`<button type="button" popovertarget="${id}" aria-label="About ${label}"
    class="relative -my-3.5 inline-grid size-11 shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 align-middle text-text-3 hover:text-hype [&:has(+[popover]:popover-open)]:text-hype focus-visible:outline-2 focus-visible:outline-hype wide:-my-1.5 wide:size-7">
    <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5"/><path d="M12 11v5m0-8v.1"/>
    </svg>
  </button><span popover="auto" id="${id}" role="group" aria-label="${label}"
    class="fixed inset-x-4 top-auto bottom-21 m-0 box-border w-auto rounded-[14px] border border-line-2 bg-surface px-3.5 pt-3 pb-0.5 text-left font-sans text-text normal-case not-italic tracking-normal shadow-[0_18px_48px_rgba(0,0,0,.24)] supports-[position-area:bottom]:inset-auto supports-[position-area:bottom]:mt-1.5 supports-[position-area:bottom]:w-[min(304px,calc(100vw-32px))] supports-[position-area:bottom]:[position-area:bottom_span-all] supports-[position-area:bottom]:[justify-self:anchor-center] supports-[position-area:bottom]:[position-try-fallbacks:flip-block]">
    <strong class="block text-[11px] font-black tracking-[.14em] text-hype uppercase">${label}</strong>
    <span class="mt-1 block text-[14.5px] leading-[1.45] font-semibold whitespace-normal">${explanation}</span>
    <a class="inline-flex min-h-11 items-center gap-1 text-[13px] font-extrabold text-hype no-underline hover:underline" href="/faq#${term}">More in the FAQ <span aria-hidden="true">→</span></a>
  </span>`;
}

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
  return isMarketId(id) ? html`<a class="no-underline hover:underline" href="/markets/${id}">${question}</a>` : html`${question}`;
}

function statusPill(status: LobbyMarket["status"]) {
  if (status === "locked") return html`<span class="pill pill-locked">${lock}Awaiting result</span>`;
  if (status === "soon") return html`<span class="pill pill-soon">${flame}Closing soon</span>`;
  return html`<span class="pill pill-live"><span class="dot"></span>Live</span>`;
}

function playerDisplay(player: PlayerDisplay, { avatarOnly, nameOnly, noLink, ring, cosmetics }: {
  avatarOnly?: boolean; nameOnly?: boolean; noLink?: boolean; ring?: boolean; cosmetics?: boolean;
} = {}) {
  const { image, initials, classes, alt } = player.avatar;
  const flair = cosmetics ? player.flair : undefined;
  const frame = playerFrameClass(flair);
  const ink = playerNameClass(flair);
  const avatarClass = [classes, ring && "av-ring", frame].filter(Boolean).join(" ");
  let avatar = html`<span class="${avatarClass}" aria-hidden="true">${initials}</span>`;
  if (image) {
    const photo = html`<img${frame ? html`` : html` class="${avatarClass}"`} src="${image}" alt="${avatarOnly ? alt : ""}" referrerpolicy="no-referrer">`;
    avatar = frame ? html`<span class="${avatarClass}">${photo}</span>` : photo;
  }
  if (avatarOnly) return avatar;
  const name = ink ? html`<span class="${ink}">${player.name}</span>` : html`${player.name}`;
  const content = nameOnly ? name : html`${avatar}<span>${name}</span>`;
  const layout = nameOnly ? "" : ` ${playerWithAvatarClass}`;
  return !noLink && player.profilePath
    ? html`<a class="${playerLinkClass}${layout}" href="${player.profilePath}">${content}</a>`
    : nameOnly ? html`<span>${content}</span>` : html`<span class="${playerWithAvatarClass}">${content}</span>`;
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
const netClass = (net: number | bigint) => net > 0 ? "text-yes" : net < 0 ? "text-no" : "";
const muted = "text-[12px] text-text-2";
const label = "text-[10.5px] font-black tracking-[.12em] text-text-3 uppercase";
const choiceDot = "before:mr-[5px] before:inline-block before:size-2 before:rounded-[50%] before:bg-(--c) before:align-[1px] before:content-['']";
const trophyPlaces = { 1: "champion", 2: "2nd", 3: "3rd" };
const formDot = "grid size-7 place-items-center rounded-[8px] text-[13px] font-black";
const formColors: Record<keyof typeof results, string> = {
  won: `${formDot} bg-yes-fill text-[#03130b]`, lost: `${formDot} bg-no-tint text-no`,
  void: `${formDot} bg-locked-tint text-locked`, even: `${formDot} bg-locked-tint text-locked`,
};
const badge = "w-[52px] rounded-[8px] py-[5px] text-center text-[11px] font-black tracking-[.08em] uppercase";
const historyBadges: Record<keyof typeof results, string> = {
  won: `${badge} bg-yes-fill text-[#03130b] [box-shadow:0_0_16px_color-mix(in_srgb,var(--yes-fill)_40%,transparent)]`,
  lost: `${badge} bg-no-tint text-no`, void: `${badge} bg-locked-tint text-locked`, even: `${badge} bg-locked-tint text-locked`,
};

function shareColor(color: string) {
  if (color === "s-yes") return "text-yes";
  if (color === "s-no") return "text-no";
  return `${color} ${choiceDot}`;
}

function shareList(shares: ReturnType<typeof holdings>) {
  return append(shares.map(({ label: side, count, color }, index) =>
    html`${index ? " + " : ""}<span class="${shareColor(color)}">${credits.format(count)} ${side}</span>`));
}

function formGuide(history: Settled[]) {
  const recent = history.slice(0, 4);
  if (!recent.length) return html`<p class="relative mt-3.5 flex flex-wrap items-center gap-2.5 ${muted}">No settled positions</p>`;
  const count = (result: keyof typeof results) => recent.filter((item) => item.result === result).length;
  const even = count("even");
  return html`<div class="relative mt-3.5 flex flex-wrap items-center gap-2.5">
    <span class="${label}">Last ${recent.length}</span>
    <span class="flex gap-[5px]">${append(recent.map(({ result }) =>
      html`<span class="${formColors[result]}" aria-label="${results[result].title}" title="${results[result].title}">${results[result].form}</span>`))}</span>
    <span class="ml-auto font-mono text-[13px] font-bold text-text-2">${count("won")}W · ${count("lost")}L · ${count("void")} void${even ? ` · ${even} even` : ""}</span>
  </div>`;
}

function bustMeter(balance: number, idPrefix: string) {
  const bustLine = DEFAULT_BANKRUPTCY_THRESHOLD;
  const max = Math.max(startingBalance, balance);
  const fill = Math.max(0, balance) / max * 1000;
  const mark = bustLine / max * 1000;
  const gap = BigInt(balance) - BigInt(bustLine);
  return html`<div class="relative mt-3.5 rounded-[12px] bg-surface-2 p-3 [box-shadow:inset_0_0_0_1px_var(--line)]">
    <div class="flex items-center justify-between text-[12px] font-extrabold text-text-2">
      <span class="flex items-center gap-1.5 [&_.i]:text-no">${skull}Bust line ${bustLine}</span>
      <b class="font-mono text-[13px] ${netClass(gap)}">${gap < 0 ? `${credits.format(-gap)} below` : `${credits.format(gap)} clear`}</b></div>
    <svg class="mt-1.5 block h-[18px] w-full" viewBox="0 0 1000 18" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="${idPrefix}-bust-fill" gradientUnits="userSpaceOnUse" x2="500">
        <stop offset="0" class="[stop-color:var(--no-fill)]"/><stop offset=".36" class="[stop-color:var(--soon-fill)]"/>
        <stop offset="1" class="[stop-color:var(--yes-fill)]"/>
      </linearGradient></defs>
      <rect class="fill-surface-3" y="4" width="1000" height="10" rx="12"/>
      <rect class="bust-fill" fill="url(#${idPrefix}-bust-fill)" y="4" width="${fill}" height="10" rx="12"/>
      <line class="stroke-text stroke-2 [stroke-linecap:round]" x1="${mark}" x2="${mark}" y1="0" y2="18" vector-effect="non-scaling-stroke"/>
    </svg>
    <div class="mt-[5px] flex justify-between font-mono text-[10.5px] text-text-3"><span>0</span><span>${credits.format(max)}</span></div>
  </div>`;
}

const playerCardClass = ["relative overflow-hidden rounded-[20px] border border-line bg-player-card p-[18px] [box-shadow:var(--shadow)]",
  "before:pointer-events-none before:absolute before:-top-20 before:-right-[60px] before:size-[240px] before:rounded-[50%] before:content-['']",
  "before:bg-[radial-gradient(circle,color-mix(in_srgb,var(--hype)_45%,transparent),transparent_70%)]"].join(" ");
const rankBadge = ["absolute -right-2 -bottom-1.5 grid h-6 min-w-8 place-items-center rounded-[8px] px-1.5 font-mono text-[13px] font-extrabold",
  "text-white bg-[linear-gradient(135deg,var(--hype),var(--hype-2))] [box-shadow:0_0_0_2px_var(--surface)]"].join(" ");
const stats = ["relative mx-0 mt-4 mb-1.5 grid grid-cols-2 gap-2",
  "[&_dt]:text-[10.5px] [&_dt]:font-black [&_dt]:tracking-[.12em] [&_dt]:text-text-3 [&_dt]:uppercase",
  "[&_dd]:mx-0 [&_dd]:mt-1 [&_dd]:mb-0 [&_dd]:flex [&_dd]:flex-wrap [&_dd]:items-center [&_dd]:gap-1.5 [&_dd]:font-mono [&_dd]:text-[24px]",
  "[&_dd]:font-extrabold [&_dd]:tracking-[-.03em] [&_dd]:wrap-anywhere [&_dd_.i-coin]:size-5"].join(" ");
const stat = "rounded-[12px] px-3 py-[11px]";
const plainStat = `${stat} bg-surface-2 [box-shadow:inset_0_0_0_1px_var(--line)]`;
const cleanRecord = "rounded-[6px] bg-yes-tint px-1.5 py-[3px] font-sans text-[10px] font-black tracking-[.06em] text-yes uppercase";

type BankruptcyControls = { csrf: string; panel?: BankruptcyPanel };

const resetButton = "btn btn-ghost min-h-11 border-0 font-[inherit]";
const danger = `${resetButton} bg-no-tint! text-no!`;
const message = "m-0 text-[13px] text-text-2";

function bankruptcyContent(state: State, viewer: string, now: number, { csrf, panel }: BankruptcyControls) {
  const player = getEntry(state.players, viewer);
  const grant = player && dueAllowanceGrant(player, allowancePeriodStart(now, DEFAULT_ALLOWANCE_PERIOD));
  const prepared = player && grant !== undefined ? { ...player, balance: player.balance + grant } : player;
  const eligibility = bankruptcyEligibility(state, viewer, prepared, now);
  const token = html`<input type="hidden" name="csrf" value="${csrf}">`;
  if (panel && "proof" in panel) {
    return html`<p class="${message}">Reset your balance to ${DEFAULT_BANKRUPTCY_RESET} credits?</p>
      <div class="flex flex-wrap gap-2">
        <form method="post" action="${BANKRUPTCY_PATH}">${token}
          <input type="hidden" name="confirmation" value="${panel.proof}">
          <button class="${danger}">Confirm reset</button>
        </form>
        <form method="post" action="${BANKRUPTCY_PATH}">${token}
          <button class="${resetButton}" name="cancel" value="yes">Cancel</button>
        </form>
      </div>`;
  }
  return html`${panel ? html`<p role="status" class="${message} font-bold">${panel.notice}</p>` : ""}
    ${eligibility.reason ? html`<p class="${message}">${eligibility.reason}.</p>` : html`
      <form method="post" action="${BANKRUPTCY_PATH}">${token}
        <button class="${danger}">Reset to ${DEFAULT_BANKRUPTCY_RESET}</button>
      </form>`}`;
}

function playerCard(state: State, viewer: string, subject: string, displayPlayer: ResolvePlayer, board: LeaderboardRow[] | undefined,
  history: Settled[], settled: bigint, idPrefix: string, bankruptcy?: Markup) {
  const own = viewer === subject;
  const player = getEntry(state.players, subject);
  const balance = player?.balance ?? startingBalance;
  const display = displayPlayer(subject);
  const rankIndex = board?.findIndex((entry) => entry.userId === subject) ?? -1;
  const row = board?.[rankIndex];
  const ahead = board?.[rankIndex - 1];
  const viewerRow = board?.find((entry) => entry.userId === viewer);
  const comparison = own ? ahead : viewerRow ?? (board && { userId: viewer, equity: startingBalance, bankruptcyCount: 0 });
  const gap = row && comparison ? html` · ${equityGap(row, comparison, own)}${own
    ? playerDisplay(displayPlayer(comparison.userId), { nameOnly: true }) : empty}` : empty;
  const rank = row ? `Rank ${rankIndex + 1} of ${board?.length}` : board ? "Unranked" : "Rank unavailable";
  const bankruptcies = player?.bankruptcyCount ?? 0;
  return html`<section class="${playerCardClass}">
    <div class="relative flex items-center gap-4 ${own ? "pr-11" : ""}"><span class="pcard-av relative flex-none">${playerDisplay(display, { avatarOnly: true, ring: own, cosmetics: true })}
      ${row ? html`<b class="${rankBadge}">#${rankIndex + 1}</b>` : empty}</span>
      <div>${own ? html`<span class="pill bg-gold-fill text-[#231700]">You</span>` : empty}
        <h1 class="pcard-name mt-1.5 text-[24px]/[1.05] font-black tracking-[-.02em] italic wrap-anywhere">${playerDisplay(display, { nameOnly: true, noLink: true, cosmetics: true })}</h1>${display.flair?.title ? html`<span class="player-title">${display.flair.title.label}</span>` : empty}
        <p class="mt-1 text-[13px] text-text-2">${rank}${gap}</p></div>
    </div>
    ${player?.trophies?.length ? html`<ul aria-label="League trophies" class="relative mt-3 flex list-none flex-wrap gap-1.5 p-0">
      ${append(player.trophies.map(({ leagueName, place }) => html`<li class="rounded-full border border-line bg-gold-tint px-2.5 py-1 text-xs font-bold text-gold wrap-anywhere">${leagueName} ${trophyPlaces[place]}</li>`))}
    </ul>` : empty}
    ${player?.eventBadges?.length ? html`<div class="relative mt-3">
      <h2 id="${idPrefix}-event-badges" class="mb-1.5 text-xs font-bold text-text-2">Event badges</h2>
      <ul aria-labelledby="${idPrefix}-event-badges" class="m-0 flex list-none flex-wrap gap-1.5 p-0">
        ${append(player.eventBadges.map(({ eventName }) => html`
          <li class="max-w-full rounded-md border border-line bg-surface-2 px-2.5 py-1 text-xs font-bold text-text wrap-anywhere">
            ${eventName}
          </li>
        `))}
      </ul>
    </div>` : empty}
    <dl class="${stats} ${own ? "" : "[&>:first-child]:col-span-full"}">
      ${own ? html`
        <div class="${stat} bg-gold-tint [box-shadow:inset_0_0_0_1px_var(--gold-line)]"><dt>Stored balance</dt><dd>${coin}${credits.format(balance)}</dd></div>
      ` : empty}
      <div class="${plainStat}"><dt>Equity</dt><dd>${board ? credits.format(row?.equity ?? startingBalance) : "Unavailable"}</dd></div>
      <div class="${plainStat}"><dt>Settled net</dt><dd class="${netClass(settled)}">${signedCredits.format(settled)}</dd></div>
      <div class="${plainStat}${idPrefix === "me" ? " scroll-mt-32" : ""}"${idPrefix === "me" ? html` id="bankruptcy"` : empty}><dt>Bankruptcies${idPrefix === "me" ? termInfo("bankruptcy", "me-bankruptcy-info") : empty}</dt><dd>${credits.format(bankruptcies)}
        ${bankruptcies === 0 ? html`<span class="${cleanRecord}">Clean record</span>` : empty}</dd>
        ${bankruptcy ? html`<dd class="grid! gap-2! mt-2! font-sans! text-[13px]! tracking-normal!">${bankruptcy}</dd>` : empty}</div>
    </dl>
    ${own ? html`<p class="${muted}">Weekly credits apply at your next Slack action.</p>` : empty}
    ${formGuide(history)}
    ${own ? bustMeter(balance, idPrefix) : empty}
  </section>`;
}

const openRowClass = ["relative flex flex-col gap-2 overflow-hidden rounded-[16px] border bg-surface pt-3.5 pr-3.5 pb-3 pl-[18px] no-underline",
  "[box-shadow:var(--shadow)] before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-(--edge) before:content-['']"].join(" ");
const openStats = ["m-0 grid grid-cols-[repeat(4,minmax(0,auto))] justify-between gap-2 pt-2.5 [border-top:1px_dashed_var(--line-2)]",
  "[&_dd]:m-0 [&_dt]:font-sans [&_dt]:text-[9.5px] [&_dt]:font-black [&_dt]:tracking-[.09em] [&_dt]:text-text-3 [&_dt]:uppercase"].join(" ");
const openCell = "flex flex-col gap-0.5 font-mono text-[15px] font-extrabold wrap-anywhere";
const heading = "mb-2.5 flex items-baseline justify-between gap-2";
const headingTitle = "text-[23px] font-black tracking-[-.02em] italic";
const countBadge = "rounded-[99px] bg-surface-3 px-2 py-0.5 font-mono text-[12.5px]/[normal] font-extrabold text-text-2 not-italic";

function openRow(entry: OpenMarket, position: Holding, shares: ReturnType<typeof holdings>) {
  const soon = entry.status === "soon";
  return html`<article class="is-${entry.status} ${openRowClass} ${soon ? "border-soon-line" : "border-line"}">
    <div class="flex items-center gap-2">${statusPill(entry.status)}
      <span class="ml-auto font-mono text-[12px] font-bold ${soon ? "text-soon" : "text-text-2"}">${relativeTime(entry)}</span></div>
    <h3 class="text-[16px]/[1.25] font-extrabold">${marketTitle(entry.market)}</h3>
    ${append(shares.map((holding) => {
      const net = BigInt(holding.count) + BigInt(position.netCredits);
      return html`<dl class="${openStats}">
        <div class="${openCell}"><dt>Holding</dt><dd>${shareList([holding])}</dd></div>
        <div class="${openCell}"><dt>${position.netCredits > 0 ? "Received" : "Paid"}</dt>
          <dd>${credits.format(Math.abs(position.netCredits))}</dd></div>
        <div class="${openCell}"><dt>If ${holding.label} wins</dt><dd class="text-gold">${credits.format(holding.count)}</dd></div>
        <div class="${openCell}"><dt>Net if won</dt><dd class="${netClass(net)}">${signedCredits.format(net)}</dd></div>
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
    <div class="${heading}"><h2 class="${headingTitle}" id="${idPrefix}-open">Open positions <span class="${countBadge}">${rows.length}</span></h2></div>
    ${rows.length ? html`<div class="flex flex-col gap-2.5 min-[1000px]:grid min-[1000px]:grid-cols-2 min-[1000px]:gap-3">${append(rows)}</div>`
      : html`<p class="${muted}">No open positions</p>`}
  </section>`;
}

const historyRowClass = "grid min-h-[66px] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-[14px] border px-3.5 py-2.5 no-underline";

function historyRow({ market, position, result, date }: Settled) {
  const shares = holdings(position);
  const outcome = market.settlement?.status === "resolved" ? `${market.settlement.winner} won` : "Trades reversed";
  return html`<article class="${historyRowClass} ${result === "won" ? "border-yes-line bg-history-won" : "border-line bg-surface"}">
    <span class="${historyBadges[result]}">${results[result].label}</span>
    <div><h3 class="block text-[14.5px]/[1.25] font-extrabold wrap-anywhere">${marketTitle(market)}</h3>
      <div class="mt-[3px] block text-[12.5px] text-text-3 wrap-anywhere">${shares.length ? html`${shareList(shares)} · ` : empty}${outcome}
        ${Number.isFinite(date) ? ` · ${easternDate.format(date)}` : ""}</div>
      ${position.tradeReversal === undefined ? empty : html`<div class="text-[12.5px] text-text-3">Trade reversal: ${signedCredits.format(position.tradeReversal)} (included in net)</div>`}</div>
    <b class="font-mono text-[19px] font-extrabold ${result === "void" ? "text-text-3" : netClass(position.netCredits)}">${signedCredits.format(position.netCredits)}</b>
  </article>`;
}

export const profileSideClass = "pf-side relative min-w-0 min-[1000px]:sticky min-[1000px]:top-[122px]";
export const profileMainClass = "min-w-0 [&>section+section]:mt-[22px]";

// idPrefix keeps ids unique while a hidden page from client navigation stays mounted beside this one.
export function renderProfileContent(state: State, viewer: string, subject: string, displayPlayer: ResolvePlayer, now: number,
  idPrefix: string,
  logError: LogError = (id, error) => console.error("Profile data unavailable", id, error),
  bankruptcy?: BankruptcyControls,
) {
  const own = viewer === subject;
  const byMarket = new Map<MarketView, Holding>();
  const summaries = Object.values(state.markets).flatMap((market) => {
    if (market.deletedAt) return [];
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
  const side = playerCard(state, viewer, subject, displayPlayer, board, history, settled, idPrefix,
    bankruptcy && own && idPrefix === "me" ? bankruptcyContent(state, viewer, now, bankruptcy) : undefined);
  const main = html`
          ${own ? openPositions(entries, byMarket, idPrefix) : empty}
          <section aria-labelledby="${idPrefix}-history">
            <div class="${heading}"><h2 class="${headingTitle}" id="${idPrefix}-history">History <span class="${countBadge}">${history.length}</span></h2>
              <span class="font-mono text-[13px]/[normal] font-extrabold wrap-anywhere ${netClass(settled)}">${signedCredits.format(settled)} settled</span></div>
            ${history.length ? html`<div class="flex flex-col gap-2.5 min-[1000px]:gap-2">${append(history.map(historyRow))}</div>`
              : html`<p class="${muted}">No settled markets</p>`}
          </section>`;
  const content = html`
        <div class="${profileSideClass}">${side}</div>
        <div class="${profileMainClass}">${main}</div>`;
  return { entries, content, side, main };
}
