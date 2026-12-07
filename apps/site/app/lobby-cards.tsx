import {
  avatarDetails, eastern, holdingLabel, HOUR, isMarketId, leadingOutcomes, marketSlackLink, marketVolume,
  number, oddsPercent, outcomes, payout, positions, ranked, relativeTime, viewerCanBet,
} from "@monyo-markets/contract";
import type { LobbyMarket, MarketView, SiteProfile } from "@monyo-markets/contract";
import { cardArtDrawing } from "@monyo-markets/site-server/lobby-card-art";
import Link from "next/link.js";
import { LobbyCountdown } from "./lobby-countdown.tsx";

const outlines = {
  markets: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.8" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.8" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.8" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.8" /></>,
  results: <path d="M7.5 4h9v5a4.5 4.5 0 0 1-9 0zM7.5 6H4.5a3 3 0 0 0 3 4.2M16.5 6h3a3 3 0 0 1-3 4.2M12 13.5V17M8.5 20.5h7M9.5 17h5" />,
  leaderboard: <path d="M2.5 20.5h19M4 20.5v-6h5v6M9 20.5V9h6v11.5M15 20.5v-8h5v8" />,
  me: <><circle cx="12" cy="8" r="4" /><path d="M4 21c.9-4.3 4.2-6.5 8-6.5s7.1 2.2 8 6.5" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5V12l3 2" /></>,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2.5" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  slack: <path d="M9.5 3.5 7.5 20.5M16.5 3.5l-2 17M4 8.5h16.5M3.5 15.5H20" />,
  excluded: <><circle cx="12" cy="12" r="8.5" /><path d="M6 6l12 12" /></>,
};

export function Icon({ name }: { name: keyof typeof outlines }) {
  return <svg className="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{outlines[name]}</svg>;
}

export function Coin() {
  return <svg className="i i-coin" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="10.5" fill="#ffc83d" stroke="#c98a00" strokeWidth="1.4" />
    <circle cx="12" cy="12" r="7.4" fill="none" stroke="#d89a00" strokeWidth="1.2" />
    <path d="M8.2 15.6V8.6l3.8 4.3 3.8-4.3v7" fill="none" stroke="#6b4600" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

export function Flame() {
  return <svg className="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12.6 2.2c.5 3 2.4 4.4 3.9 6.2 1.4 1.6 2.3 3.4 2.3 5.5a6.8 6.8 0 0 1-13.6 0c0-2.9 1.5-4.9 3-6.2.1 1.8.8 3 2.1 3.7-.4-3.6.5-6.7 2.3-9.2z" />
  </svg>;
}

export function avatar(id: string, profiles: ReadonlyMap<string, SiteProfile>, ring = false) {
  const { image, initials, classes } = avatarDetails(id, profiles, ring);
  return image
    ? <img className={classes} src={image} alt="" referrerPolicy="no-referrer" />
    : <span className={classes} aria-hidden="true">{initials}</span>;
}

type Viewer = {
  id: string;
  profiles: ReadonlyMap<string, SiteProfile>;
  holdings: ReadonlyMap<string, ReturnType<typeof positions>[number]>;
  workspaceUrl: string;
  now: number;
  canTrade: boolean;
};

const chip = "inline-flex min-h-6 max-w-full items-center gap-[5px] rounded-[99px] text-[12px] font-extrabold wrap-anywhere";

function creator(market: MarketView, viewer: Viewer) {
  const name = viewer.profiles.get(market.creatorId)?.name ?? market.creatorId;
  const shares = holdingLabel(viewer.holdings.get(market.id));
  return <>{avatar(market.creatorId, viewer.profiles)}<span>{`by ${name}`}</span>
    {market.choices && <span className="chip-kind">Multiple choice</span>}
    {market.creatorId === viewer.id && <span className={`${chip} px-[9px] text-hype [box-shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--hype)_55%,transparent)]`}>Your market</span>}
    {shares && <span className={`${chip} pr-[9px] pl-1 bg-gold-tint text-gold [box-shadow:inset_0_0_0_1px_var(--gold-line)]`}><Coin />{`You hold ${shares}`}</span>}
  </>;
}

export const livePill = <span className="pill pill-live animate-live-pulse"><span className="dot" />Live</span>;
export const oddsShine = "isolate overflow-hidden after:pointer-events-none after:absolute after:inset-0 after:-z-1 after:odds-shine";

function StatusPill({ status }: { status: LobbyMarket["status"] }) {
  if (status === "locked") return <span className="pill pill-locked"><Icon name="lock" />Awaiting result</span>;
  if (status === "soon") return <span className="pill pill-soon"><Flame />Closing soon</span>;
  return livePill;
}

const stretchedLink = "after:absolute after:inset-0 after:z-1 focus-visible:after:rounded-[inherit] focus-visible:after:[outline:3px_solid_var(--hype)] focus-visible:after:[outline-offset:-4px]";

function MarketTitle({ id, question, className }: Pick<MarketView, "id" | "question"> & { className: string }) {
  return isMarketId(id) ? <Link className={`${stretchedLink} ${className}`} href={`/markets/${id}`}>{question}</Link> : question;
}

function betButton(entry: LobbyMarket, viewer: Viewer, layout: string) {
  const { id } = entry.market;
  if (viewer.canTrade && isMarketId(id) && viewerCanBet(entry, viewer.id)) {
    return <Link className={`btn btn-slack ${layout}`} href={`/markets/${id}#trade`}>Bet</Link>;
  }
  const link = marketSlackLink(entry, viewer.id, viewer.workspaceUrl);
  return link && <a className={`btn ${link.canBet ? "btn-slack" : "btn-ghost"} ${layout}`} href={link.href}>
    <Icon name="slack" />{link.canBet ? "Bet in Slack" : "Open in Slack"}
  </a>;
}

function marketOdds({ market, status }: LobbyMarket, large = false) {
  const odds = market.choices ? ranked(market) : outcomes(market);
  const leaders = market.choices ? leadingOutcomes(market) : [];
  const favorite = leaders.length === 1 ? leaders[0] : undefined;
  const final = status === "locked";
  const shown = large ? odds : odds.slice(0, 3);
  let offset = 0;
  return <>
    {market.choices ? <div className="ch-list">{shown.map(({ label, price, color }) =>
      <div className={`ch-row ${color}`} key={label}>
        <svg className="ch-fill" viewBox="0 0 10000 1" preserveAspectRatio="none" aria-hidden="true"><rect width={price} height="1" /></svg>
        <span className="ch-dot" /><span className="ch-label">{label}</span>
        {label === favorite && <span className="ch-fav">Fav</span>}
        <b className="ch-px">{oddsPercent(price)}<small>%</small></b><span className="ch-mult">{final ? "final" : payout(price)}</span>
      </div>)}
      {odds.length > shown.length && <span className="pl-1 text-[12px] font-bold text-text-3">{`+${odds.length - shown.length} more choices`}</span>}
    </div> : odds.map(({ label, price, color }) =>
      <div className={`tile tile-${color}${large ? " tile-lg" : ""} ${oddsShine}`} key={label}>
        <span className="tile-l"><span className="tile-side">{label}</span>
          <span className="tile-mult">{final ? "final" : `pays ${payout(price)}`}</span></span>
        <span className="tile-px">{oddsPercent(price)}<small>%</small></span>
      </div>)}
    <svg className="bar" viewBox="0 0 10000 7" preserveAspectRatio="none" aria-hidden="true">
      {odds.map(({ label, price, color }) => {
        const start = offset;
        offset += price;
        return <rect key={label} className={`odds-fill ${color}`} x={start} width={price} height="7" />;
      })}
    </svg>
  </>;
}

const tag = ["pill relative nth-1:[--lobby-tag-delay:0s] nth-2:[--lobby-tag-delay:2.4s] nth-3:[--lobby-tag-delay:4.8s]",
  "after:pointer-events-none after:absolute after:inset-[-2px] after:rounded-[inherit] after:border after:border-current after:opacity-0 after:animate-tag-wiggle"].join(" ");
const throb = "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:animate-closing-throb";

// Each card hides itself under the filters its status does not match.
const cardStatus = {
  live: ["border-line bg-surface [box-shadow:var(--shadow)] hover:border-line-2 wide:[box-shadow:none]",
    "group-has-[#filter-soon:checked]/lobby:hidden group-has-[#filter-locked:checked]/lobby:hidden"].join(" "),
  soon: [throb, "border-soon-line bg-soon-card [box-shadow:var(--shadow),0_0_30px_color-mix(in_srgb,var(--soon-fill)_16%,transparent)]",
    "wide:border-line wide:[box-shadow:inset_0_0_0_1px_var(--soon-line)] group-has-[#filter-locked:checked]/lobby:hidden"].join(" "),
  locked: ["animate-locked-stripes border-line bg-locked-card [box-shadow:var(--shadow)] hover:border-line-2 wide:[box-shadow:none]",
    "group-has-[#filter-live:checked]/lobby:hidden group-has-[#filter-soon:checked]/lobby:hidden"].join(" "),
};

const card = [
  "relative grid grid-cols-[minmax(0,1fr)] overflow-hidden rounded-[16px] border pt-3.5 pr-3.5 pb-3 pl-[18px]",
  "[grid-template-areas:'status'_'q'_'by'_'x'_'odds'_'foot']",
  "before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-(--edge)",
  "nth-[3n]:[--lobby-tag-offset:.8s] nth-[3n+1]:[--lobby-tag-offset:1.6s] nth-[3n+2]:[--lobby-tag-offset:0s]",
  "wide:grid-cols-(--board-cols) wide:grid-rows-[auto_auto_auto_1fr] wide:gap-x-[18px] wide:rounded-none wide:border-x-0 wide:border-t-0",
  "wide:pt-4 wide:pr-5 wide:pb-4 wide:pl-6 wide:last:border-b-0",
  "wide:[grid-template-areas:'status_q_odds_foot'_'status_by_odds_foot'_'status_x_odds_foot'_'status_._odds_foot']",
].join(" ");

export function marketCard(entry: LobbyMarket, viewer: Viewer, mostActive: boolean) {
  const { market, status, created } = entry;
  const isNew = viewer.now >= created && viewer.now - created < 48 * HOUR;
  const longshot = status !== "locked" && outcomes(market).some(({ price }) => price <= 1_000);
  const { shares, split } = marketVolume(market);
  const excluded = market.excludedIds.map(id => viewer.profiles.get(id)?.name ?? id);
  return <article className={`mkt is-${status} ${card} ${cardStatus[status]}`} key={market.id}>
    <div className="flex flex-wrap items-center gap-1.5 [grid-area:status] wide:flex-col wide:items-start wide:gap-2"><StatusPill status={status} />
      <span className={`order-2 ml-auto inline-flex items-center gap-[5px] font-mono text-[12.5px] font-bold whitespace-nowrap [&_.i]:size-3.5 wide:order-1 wide:ml-0 ${status === "soon" ? "text-soon" : "text-text-2"}`}>
        <Icon name={status === "locked" ? "lock" : "clock"} />{relativeTime(entry)}</span>
      <span className="order-1 flex gap-1.5 empty:hidden wide:order-2 wide:flex-wrap">
        {isNew && <span className={`${tag} text-hype [box-shadow:inset_0_0_0_1.5px_var(--hype)]`}>New</span>}
        {mostActive && <span className={`${tag} text-no [box-shadow:inset_0_0_0_1.5px_var(--live)]`}>Most action</span>}
        {longshot && <span className={`${tag} bg-gold-tint text-gold [box-shadow:inset_0_0_0_1.5px_var(--gold-line)]`}>Longshot</span>}
      </span>
    </div>
    <h3 className="mkt-q mt-2 mb-1 text-[18.5px]/[1.22] font-extrabold tracking-[-.01em] wrap-anywhere [grid-area:q] wide:mt-0 wide:mb-1.5 wide:text-[18px]">
      <MarketTitle id={market.id} question={market.question} className="flex min-h-11 items-center text-text no-underline wide:min-h-[22px]" />
    </h3>
    <div className="mkt-by flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[15px] text-text-2 wrap-anywhere [grid-area:by]">{creator(market, viewer)}</div>
    {excluded.length > 0 && <span className="mt-2 flex items-center gap-1.5 text-[12.5px] text-text-2 wrap-anywhere [grid-area:x] [&_.i]:size-3.5 [&_.i]:text-no">
      <Icon name="excluded" />{`Can't bet: ${excluded.join(", ")}`}</span>}
    <div className={`mkt-odds${status === "locked" ? " is-final" : ""} mt-3 grid grid-cols-2 gap-2 [grid-area:odds] wide:mt-0 wide:self-center`}>{marketOdds(entry)}</div>
    <div className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-2 [grid-area:foot] wide:mt-0 wide:flex-col wide:items-stretch wide:justify-center wide:gap-x-2 wide:self-center wide:text-center">
      <span className="text-[12.5px] text-text-3 wide:order-2"><b className="font-mono font-extrabold text-text">{number.format(shares)}</b> shares in play
        {split && <span className="wide:block"><i className="not-italic wide:hidden"> · </i>{split}</span>}</span>
      {betButton(entry, viewer, "ml-auto wide:order-1 wide:ml-0")}
    </div>
  </article>;
}

const feature = ["feature relative mb-3 block overflow-hidden rounded-[20px] border border-soon-line bg-feature-card p-3",
  "[box-shadow:var(--shadow),0_0_44px_color-mix(in_srgb,var(--soon-fill)_12%,transparent)] wide:mb-0 wide:px-4 wide:pt-3.5 wide:pb-[18px]"].join(" ");

export function featuredMarket(entry: LobbyMarket, viewer: Viewer) {
  const { market, status, remaining } = entry;
  const { art, drawing } = cardArtDrawing(market);
  const closeAt = new Date(market.closeAt).toISOString();
  return <article className={`${feature}${status === "soon" ? ` ${throb}` : ""}`} aria-label="Closing soonest">
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2.5">
      <div className="market-sleeve col-span-full">
        <div>
          <div className="flex flex-wrap items-center gap-2"><StatusPill status={status} />
            <span className="text-[11.5px] font-black tracking-[.2em] text-[#f8d8b6] uppercase">{status === "soon" ? "Last call" : "Closing next"}</span></div>
          <h2 className="mt-2 text-[24px]/[1.08] font-black tracking-[-.02em] text-balance italic wrap-anywhere wide:text-[30px]">
            <MarketTitle id={market.id} question={market.question} className="text-inherit no-underline" />
          </h2>
        </div>
        <svg className="market-art" data-market-art={art} viewBox="0 0 100 100" aria-hidden="true" focusable="false"
          dangerouslySetInnerHTML={{ __html: drawing }} />
      </div>
      <div className="feature-by flex flex-wrap items-center gap-2 text-[15px] text-text-2 wrap-anywhere">{creator(market, viewer)}</div>
      <LobbyCountdown key={closeAt} closeAt={closeAt} remaining={remaining} label={relativeTime(entry)}
        date={`${eastern.format(Date.parse(market.closeAt))} ET`} />
    </div>
    <div className="feature-grid mt-3 grid gap-2.5 wide:grid-cols-[minmax(0,1fr)_auto] wide:gap-4">
      <div className="grid grid-cols-2 gap-2.5">{marketOdds(entry, true)}</div>{betButton(entry, viewer, "btn-xl")}
    </div>
  </article>;
}
