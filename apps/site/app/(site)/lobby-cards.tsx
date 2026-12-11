import {
  eastern, holdingLabel, HOUR, isMarketId, leadingOutcomes, marketSlackLink, marketVolume,
  number, oddsPercent, outcomes, payout, positions, ranked, relativeTime, viewerCanBet,
} from "@monyo-markets/contract";
import type { linkState, LobbyMarket, MarketLink, MarketView, ResolvePlayer } from "@monyo-markets/contract";
import { Fragment } from "react";
import { Player } from "./player.tsx";
import { cardArtDrawing } from "@monyo-markets/site-server/lobby-card-art";
import Link from "next/link.js";
import { LobbyCountdown } from "./lobby-countdown.tsx";
import { MarketNoteLine } from "./market-note.tsx";
import { EventChip } from "../event-links.tsx";

import { Coin, Flame, Icon } from "../site-icons.tsx";
export { Coin, Flame, Icon } from "../site-icons.tsx";

type Viewer = {
  id: string;
  displayPlayer: ResolvePlayer;
  holdings: ReadonlyMap<string, ReturnType<typeof positions>[number]>;
  workspaceUrl: string;
  now: number;
  canTrade: boolean;
};

const chip = "inline-flex min-h-6 max-w-full items-center gap-[5px] rounded-[99px] text-[12px] font-extrabold wrap-anywhere";

function creator(market: MarketView, viewer: Viewer, compact = false) {
  const shares = holdingLabel(viewer.holdings.get(market.id));
  return <><Player player={viewer.displayPlayer(market.creatorId)} prefix={compact ? undefined : "by "} linkClassName="relative z-2" />
    {market.choices && <span className="chip-kind">Multiple choice</span>}
    {market.legs && <span className="text-[12px] font-bold text-text-2">{`${market.legs.length} legs`}</span>}
    {market.creatorId === viewer.id && <span className={`${chip} px-[9px] text-hype [box-shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--hype)_55%,transparent)]`}>Your market</span>}
    {shares && <span className={`${chip} pr-[9px] pl-1 [&_.i-coin]:shrink-0 bg-gold-tint text-gold [box-shadow:inset_0_0_0_1px_var(--gold-line)] ${compact ? "text-[10px]! [&_.i-coin]:size-4" : ""}`}><Coin /><span className="truncate" title={`You hold ${shares}`}>{`You hold ${shares}`}</span></span>}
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

export function MarketKindTag({ market }: { market: Pick<MarketView, "legs" | "condition"> }) {
  if (market.legs) return <span className={[
    "pill bg-[color-mix(in_srgb,var(--c1)_10%,var(--surface))]",
    "text-[color:color-mix(in_srgb,var(--c1)_65%,var(--text))] [box-shadow:inset_0_0_0_1.5px_var(--c1)]",
  ].join(" ")}>Parlay</span>;
  if (market.condition) return <span className="pill h-5! bg-surface-3 px-2! text-[10px]! text-text-2">Only if</span>;
  return null;
}

const cardEdge = "before:pointer-events-none before:absolute before:inset-y-0 before:left-0";
const parlayCardStyle = [cardEdge, "isolate before:-z-1 before:w-full before:bg-no-repeat",
  "before:bg-[linear-gradient(var(--c1),var(--hype)),radial-gradient(ellipse_at_top_left,color-mix(in_srgb,var(--hype)_16%,transparent),transparent_72%)]",
  "before:bg-size-[4px_100%,100%_100%]",
].join(" ");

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
  "nth-[3n]:[--lobby-tag-offset:.8s] nth-[3n+1]:[--lobby-tag-offset:1.6s] nth-[3n+2]:[--lobby-tag-offset:0s]",
  "wide:grid-cols-(--board-cols) wide:grid-rows-[auto_auto_auto_1fr] wide:gap-x-[18px] wide:rounded-none wide:border-x-0 wide:border-t-0",
  "wide:pt-4 wide:pr-5 wide:pb-4 wide:pl-6 wide:last:border-b-0",
  "wide:[grid-template-areas:'status_q_odds_foot'_'status_by_odds_foot'_'status_x_odds_foot'_'status_._odds_foot']",
].join(" ");

const compactOdds = [
  "[&_.tile]:min-h-9! [&_.tile]:rounded-[9px]! [&_.tile]:px-2! [&_.tile]:py-1!",
  "[&_.tile-px]:text-xl! [&_.tile-mult]:text-[9px]! [&_.bar]:h-1!",
].join(" ");

type EventCardLayout = { legQuestion: (id: string) => string | undefined; legStatus?: (leg: MarketLink) => ReturnType<typeof linkState> };

const legLabels = {
  pending: ["Open", "text-text-3"], met: ["Won", "text-yes"], missed: ["Lost", "text-no"], voided: ["Voided", "text-text-3"],
} as const;

function eventMarketCard(entry: LobbyMarket, viewer: Viewer, layout: EventCardLayout) {
  const { market, status } = entry;
  const title = <MarketTitle id={market.id} question={market.question}
    className="flex min-h-11 items-center text-inherit no-underline wide:min-h-6" />;
  const odds = <div className="event-odds grid min-w-0 grid-cols-2 gap-1">{marketOdds(entry)}</div>;
  if (market.legs && status !== "locked") {
    const { art, drawing } = cardArtDrawing(market);
    return <article key={market.id} className="event-market relative overflow-hidden rounded-[14px] border border-line-2 bg-surface">
      <header className="event-parlay-sleeve relative isolate overflow-hidden px-4 py-3 text-white">
        <div className="flex items-center gap-2 text-xs font-bold"><MarketKindTag market={market} />{market.legs.length} legs</div>
        <h3 className="max-w-[85%] text-[24px]/[1.04] font-black tracking-tight italic">{title}</h3>
        <svg className="market-art absolute top-3 right-3 -z-1 w-[46px]!" data-market-art={art} viewBox="0 0 100 100" aria-hidden="true" focusable="false"
          dangerouslySetInnerHTML={{ __html: drawing }} />
      </header>
      <div className="px-3 pt-2 pb-3">
        <ul className="mb-2 grid gap-1.5">
          {market.legs.map(leg => {
            const legStatus = layout.legStatus?.(leg);
            return <li key={leg.marketId} className="flex items-baseline gap-2 text-xs font-bold wrap-anywhere">
              <strong className={`min-w-8 shrink-0 rounded border px-1 text-center font-mono text-[9px] ${leg.outcome === "NO"
                ? "border-no-line bg-no-tint text-no" : leg.outcome === "YES" ? "border-yes-line bg-yes-tint text-yes" : "border-line bg-surface-2 text-text-2"}`}>{leg.outcome}</strong>
              {legStatus ? <span>{layout.legQuestion(leg.marketId) ?? "Linked market"}
                <small className={`ml-2 font-mono text-[9px] tracking-wider uppercase ${legLabels[legStatus][1]}`}>{legLabels[legStatus][0]}</small>
              </span> : layout.legQuestion(leg.marketId) ?? "Linked market"}
            </li>;
          })}
        </ul>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          {odds}<Link className="btn btn-ghost px-2.5! text-xs!" href={`/markets/${market.id}`}>View parlay</Link>
        </div>
      </div>
    </article>;
  }
  return <article key={market.id} className="event-market relative grid grid-cols-[minmax(0,1fr)_minmax(112px,31%)] items-center gap-2 px-3 py-2 wide:px-4">
    <div className="min-w-0">
      <h3 className="text-[15px]/[1.2] font-extrabold tracking-tight wrap-anywhere wide:text-base">{title}</h3>
      <div className="flex flex-wrap items-center gap-x-2 text-xs text-text-2 [&_.i]:size-3">
        {creator(market, viewer)}
        <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold">
          <Icon name={status === "locked" ? "lock" : "clock"} />{relativeTime(entry)}</span>
      </div>
    </div>
    {odds}
  </article>;
}

export function marketCard(entry: LobbyMarket, viewer: Viewer, mostActive: boolean, eventLayout?: EventCardLayout) {
  if (eventLayout) return eventMarketCard(entry, viewer, eventLayout);
  const { market, status, created } = entry;
  const isNew = viewer.now >= created && viewer.now - created < 48 * HOUR;
  const longshot = status !== "locked" && outcomes(market).some(({ price }) => price <= 1_000);
  const { shares, split } = marketVolume(market);
  const excluded = market.excludedIds;
  const style = market.legs ? parlayCardStyle : `${cardEdge} before:w-1 before:bg-(--edge)`;
  const eventRow = entry.event ? [
    "max-wide:grid-cols-[minmax(0,1fr)_auto] max-wide:gap-x-2 max-wide:pt-2.5! max-wide:pb-2!",
    "max-wide:[grid-template-areas:'status_status'_'q_q'_'by_by'_'x_x'_'odds_foot']",
    "max-wide:[&_.pill]:px-2! max-wide:[&_.pill]:text-[9px]!",
  ].join(" ") : "";
  const compactTime = Boolean(entry.event) && status !== "locked" && !entry.earlyClosed;
  return <article className={`mkt is-${status} ${card} ${cardStatus[status]} ${style} ${eventRow}`} key={market.id}>
    <div className="flex flex-wrap items-center gap-1.5 [grid-area:status] wide:flex-col wide:items-start wide:gap-2"><StatusPill status={status} />
      <span className={`order-2 ml-auto inline-flex items-center gap-[5px] font-mono text-[12.5px] font-bold whitespace-nowrap [&_.i]:size-3.5 wide:order-1 wide:ml-0 ${status === "soon" ? market.legs ? "text-[color:color-mix(in_srgb,var(--soon)_75%,var(--text))]" : "text-soon" : "text-text-2"} ${entry.event ? "max-wide:text-[11px]!" : ""}`}>
        <Icon name={status === "locked" ? "lock" : "clock"} />
        <span>{compactTime && <span className="sr-only wide:not-sr-only">Closes in </span>}{relativeTime(entry, compactTime)}</span></span>
      <span className="order-1 flex flex-wrap items-center gap-1.5 empty:hidden wide:order-2">
        {isNew && <span className={`${tag} text-hype [box-shadow:inset_0_0_0_1.5px_var(--hype)]`}>New</span>}
        {mostActive && <span className={`${tag} text-no [box-shadow:inset_0_0_0_1.5px_var(--live)]`}>Most action</span>}
        {longshot && <span className={`${tag} bg-gold-tint text-gold [box-shadow:inset_0_0_0_1.5px_var(--gold-line)]`}>Longshot</span>}
        <MarketKindTag market={market} />
      </span>
    </div>
    <div className="min-w-0 [grid-area:q]">
      <h3 className={`mkt-q mt-2 mb-1 text-[18.5px]/[1.22] font-extrabold tracking-[-.01em] wrap-anywhere wide:mt-0 wide:mb-1.5 wide:text-[18px] ${entry.event ? "max-wide:text-[15.5px]!" : ""}`}>
        <MarketTitle id={market.id} question={market.question} className="flex min-h-11 items-center text-text no-underline wide:min-h-[22px]" />
      </h3>
      {market.note && <MarketNoteLine note={market.note} />}
    </div>
    <div className={`mkt-by flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[15px] text-text-2 wrap-anywhere [grid-area:by] ${entry.event ? "text-[11px]! wide:text-xs!" : ""}`}>
      {creator(market, viewer, Boolean(entry.event))}{entry.event && <EventChip event={entry.event} placement="lobby" />}
    </div>
    {excluded.length > 0 && <span className="mt-2 flex items-center gap-1.5 text-[12.5px] text-text-2 wrap-anywhere [grid-area:x] [&_.i]:size-3.5 [&_.i]:text-no">
      <Icon name="excluded" /><span>Can't bet: {excluded.map((id, index) => <Fragment key={id}>
        {index > 0 && ", "}<Player player={viewer.displayPlayer(id)} nameOnly linkClassName="relative z-2" />
      </Fragment>)}</span></span>}
    <div className={`mkt-odds${status === "locked" ? " is-final" : ""} mt-3 grid grid-cols-2 gap-2 [grid-area:odds] wide:mt-0 wide:self-center ${entry.event ? `${compactOdds} max-wide:mt-1.5! max-wide:gap-y-1` : ""}`}>{marketOdds(entry)}</div>
    <div className={`mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-2 [grid-area:foot] wide:mt-0 wide:flex-col wide:items-stretch wide:justify-center wide:gap-x-2 wide:self-center wide:text-center ${entry.event ? "max-wide:mt-1.5! max-wide:self-start" : ""}`}>
      <span className={`text-[12.5px] text-text-3 wide:order-2 ${entry.event ? "max-wide:sr-only" : ""}`}><b className="font-mono font-extrabold text-text">{number.format(shares)}</b> shares in play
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
  const style = market.legs ? ` ${parlayCardStyle}` : "";
  const event = entry.event;
  const eventSleeve = event ? "-mx-3 -mt-3 min-h-[124px] grid-cols-1! rounded-none! wide:-mx-4 wide:-mt-3.5 wide:min-h-[150px]" : "";
  return <article className={`${feature}${status === "soon" ? ` ${throb}` : ""}${style} ${event ? "wide:pb-3!" : ""}`} aria-label="Closing soonest">
    <div className={`grid items-center gap-2.5 ${event ? "grid-cols-[minmax(0,1fr)_auto]" : "grid-cols-1 min-[601px]:grid-cols-[minmax(0,1fr)_auto]"}`}>
      <div className={`market-sleeve col-span-full ${eventSleeve}`}>
        <div className={event ? "col-start-1 row-start-1" : undefined}>
          <div className="flex flex-wrap items-center gap-2"><StatusPill status={status} />
            <MarketKindTag market={market} />
            {event ? <EventChip event={event} placement="featured" />
              : <span className="text-[11.5px] font-black tracking-[.2em] text-[#f8d8b6] uppercase">{status === "soon" ? "Last call" : "Closing next"}</span>}
          </div>
          <h2 className={`mt-2 text-[24px]/[1.08] font-black tracking-[-.02em] text-balance italic wrap-anywhere wide:text-[30px] ${event ? "mt-0! max-w-[calc(100%-65px)] wide:max-w-[75%] wide:text-[36px]!" : ""}`}>
            <MarketTitle id={market.id} question={market.question} className="text-inherit no-underline" />
          </h2>
        </div>
        <svg className={`market-art${event ? " pointer-events-none col-start-1 row-start-1 w-[65px]! justify-self-end wide:mr-1 wide:w-[96px]!" : ""}`} data-market-art={art} viewBox="0 0 100 100" aria-hidden="true" focusable="false"
          dangerouslySetInnerHTML={{ __html: drawing }} />
      </div>
      {market.note && <div className="col-span-full"><MarketNoteLine note={market.note} /></div>}
      <div className={`feature-by flex flex-wrap items-center gap-2 text-[15px] text-text-2 wrap-anywhere ${event ? "text-xs!" : ""}`}>{creator(market, viewer, Boolean(event))}</div>
      <LobbyCountdown key={closeAt} closeAt={closeAt} remaining={remaining} label={relativeTime(entry)} compact={Boolean(event)}
        date={`${eastern.format(Date.parse(market.closeAt))} ET`} />
    </div>
    <div className={`feature-grid mt-3 grid gap-2.5 wide:grid-cols-[minmax(0,1fr)_auto] wide:gap-4 ${event ? "mt-2! grid-cols-[minmax(0,1fr)_auto] items-center" : ""}`}>
      <div className={`grid grid-cols-2 gap-2.5 ${event ? `${compactOdds} gap-y-1` : ""}`}>{marketOdds(entry, true)}</div>
      {betButton(entry, viewer, event ? "btn-xl min-h-11! px-4! text-sm! tracking-normal! normal-case!" : "btn-xl")}
    </div>
  </article>;
}
