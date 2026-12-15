import { eventEditPath, eventPage, findEvent, findMarket, positions, remainingParts } from "@monyo-markets/contract";
import { MANAGE_COOKIE } from "@monyo-markets/site-server";
import type { EventRecord, EventTiming, LeaguePage } from "@monyo-markets/contract";
import Link from "next/link.js";
import { notFound } from "next/navigation.js";
import type { ReactNode } from "react";
import { playerEvents } from "../../../../player-events.ts";
import { readSitePage } from "../../../../site-page-request.ts";
import { eventDate, eventDateParts, eventDateRange, EventIcon, eventsPopoverId } from "../../../event-links.tsx";
import { RefreshOnShow } from "../../../refresh-on-show.tsx";
import { ShellData } from "../../../site-frame.tsx";
import { Icon, marketCard } from "../../lobby-cards.tsx";
import { PageMain } from "../../page-main.tsx";
import { Player } from "../../player.tsx";
import { LeagueMarkets, LeagueStandings, RankLink, SeasonTrack } from "./league.tsx";

type Props = { params: Promise<{ id: string }> };

const sectionLabels = {
  open: ["open", "Open markets", "bg-hype"],
  awaiting: ["awaiting", "Awaiting result", "bg-soon-fill"],
  settled: ["settled", "Settled markets", "bg-locked"],
} as const;
type Section = keyof typeof sectionLabels;

function eventTime(event: EventRecord, timing: EventTiming, now: number) {
  if (timing === "past") return `Ended ${eventDate(event.endsAt)}`;
  const current = timing === "current";
  const { days, hours, minutes } = remainingParts(Date.parse(current ? event.endsAt : event.startsAt) - now);
  const duration = days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m` : "<1m";
  return `${current ? "Ends" : "Starts"} in ${duration}`;
}

function EventHero({ event, now, timing, counts, canCreate, season, standing }: {
  event: EventRecord; now: number; timing: EventTiming; counts: Record<Section, number>; canCreate: boolean;
  season?: LeaguePage["season"]; standing?: LeaguePage["standings"][number];
}) {
  const league = event.kind === "league";
  const create = league ? "/create" : `/create?event=${encodeURIComponent(event.id)}`;
  const { month, day } = eventDateParts(event.startsAt);
  const daysLeft = league && timing === "current" ? remainingParts(Date.parse(event.endsAt) - now).days : null;
  return <header className="overflow-hidden rounded-[18px] border border-line bg-surface [box-shadow:var(--shadow)]">
    <div className={league ? "event-mast py-[18px]!" : "event-mast"} data-kind={event.kind} data-timing={timing}>
      <div className={league ? "min-w-0 grow" : "min-w-0"}>
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-bold">
          <span className="inline-flex items-center gap-1 rounded-md border border-white/40 bg-white/5 px-2 py-1 font-sans text-[10px] font-extrabold tracking-widest uppercase [&_svg]:size-3.5">
            <EventIcon league={league} />{event.kind}</span>
          <span>{season?.label ?? eventTime(event, timing, now)}</span>
        </div>
        <h1 className={`my-2 font-black tracking-[-.055em] uppercase italic wrap-anywhere ${league ? "text-[clamp(32px,9.5vw,54px)]/[.98]" : "text-[clamp(32px,8vw,54px)]/[.98]"}`}>{event.name}</h1>
        <div className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[11px] font-bold wide:text-[13px] [&_.i]:size-4">
          {season ? <><Icon name="calendar" />
            <span title={`${eventDate(event.startsAt, true)} to ${eventDate(event.endsAt, true)}`}>{eventDateRange(event)}</span>
            {daysLeft !== null && <span className="text-white/70">· {daysLeft === 0 ? "<1 day" : `${daysLeft} ${daysLeft === 1 ? "day" : "days"}`} left</span>}
          </> : <><Icon name="clock" />
            <time dateTime={event.startsAt}>{eventDate(event.startsAt, true)}</time><span>to</span>
            <time dateTime={event.endsAt}>{eventDate(event.endsAt, true)}</time>
          </>}
        </div>
        {season && <SeasonTrack season={season} />}
      </div>
      <div className={league ? "event-art h-[145px]!" : "event-art"} aria-hidden="true">
        <span className={league ? "absolute top-[17px] right-[33px] h-[125px] w-[108px] rotate-[14deg] rounded-md border-2 border-[#153b37] [background:repeating-linear-gradient(#c7e7d1_0_12px,#8aa99f_13px,#c7e7d1_14px)] [box-shadow:6px_7px_#153b3770]" : "event-record"} />
        <span className="event-date-sheet"><small>{month}</small><b>{day}</b><i /></span>
        <span className="event-spark" /><span className="event-spark event-spark-small" />
      </div>
    </div>
    {league && event.description && <div className="flex items-start gap-2.5 border-b border-line border-l-4 border-l-c10 bg-[color-mix(in_srgb,var(--c10)_8%,var(--surface))] px-3 py-2.5 text-[13px] text-text-2 wide:px-6 wide:text-sm">
      <span className="mt-0.5 shrink-0 [&_.i]:size-4"><Icon name="admin" /></span>
      <p className="wrap-anywhere"><b className="block text-[10px] tracking-[.13em] text-text uppercase">Fair game</b>{event.description}</p>
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-x-2 px-3 pt-1 pb-3 wide:px-5 wide:py-2">
      {league ? standing && <RankLink standing={standing} /> : <nav aria-label="Markets by status" className="flex flex-wrap gap-1">
        {(Object.keys(sectionLabels) as Section[]).map(key => {
          const [label, , color] = sectionLabels[key];
          const content = <><span className={`size-1.5 rounded-full ${color}`} /><b className="font-mono text-text">{counts[key]}</b>{label}</>;
          const className = "inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-xs font-bold text-text-2 no-underline";
          return counts[key] ? <a key={key} href={`#event-${key}`} className={`${className} hover:bg-surface-2`}>{content}</a>
            : <span key={key} className={className}>{content}</span>;
        })}
      </nav>}
      {!league && event.description && <p className="order-first w-full border-b border-line py-2.5 text-[13px] text-text-2 wrap-anywhere wide:text-sm">
        {event.description}
      </p>}
      {canCreate && timing !== "past" && <div className="grid w-full grid-cols-2 gap-2 min-[691px]:w-auto">
        <Link className="btn btn-slack min-h-11!" href={create}>+ Create a market</Link>
        <Link className="btn btn-ghost min-h-11!" href={`${create}${league ? "?" : "&"}parlay=1`}>Create a parlay</Link>
      </div>}
    </div>
  </header>;
}

function GroupTitle({ children, count, primary }: { children: ReactNode; count: number; primary?: boolean }) {
  return <h2 className={`mb-2 flex items-center gap-2 font-black tracking-tight ${primary ? "text-[22px] uppercase italic" : "text-lg"}`}>{children}
    <span className="rounded-full border border-line bg-surface-2 px-2 font-mono text-xs text-text-2">{count}</span>
  </h2>;
}

export async function generateMetadata({ params }: Props) {
  const { state } = await readSitePage();
  const event = state && findEvent(state, (await params).id);
  return event ? { title: `${event.name} · Monyo Markets` } : {};
}

export default async function EventRoute({ params }: Props) {
  const request = await readSitePage();
  if ("error" in request) throw request.error;
  const { state, access, config, displayPlayer, display, candidates, now } = request;
  if (!state) return null;
  const event = findEvent(state, (await params).id);
  if (!event) notFound();
  const { timing, open, parlays, awaiting, settled, league } = eventPage(state, event, candidates, now, id => displayPlayer(id).name);
  const openCount = open.length + parlays.length;
  const showOpen = openCount > 0 || (timing !== "past" && !awaiting.length && !settled.length);
  const viewer = {
    id: access.userId, displayPlayer, workspaceUrl: config.slackWorkspaceUrl, now, canTrade: Boolean(config.action),
    holdings: new Map(positions(state, access.userId, now).map(holding => [holding.marketId, holding])),
  };
  const eventLayout = { legQuestion: (id: string) => findMarket(state, id)?.question };
  const canEdit = Boolean(config.action) && event.kind === "event" && event.createdBy === access.userId;
  const notice = canEdit && playerEvents().notice(access.session, access.cookies.get(MANAGE_COOKIE), event.id);
  const rows = "event-market-rows divide-y divide-line overflow-hidden rounded-[14px] border border-line bg-surface";
  return <PageMain className="event-page">
    <RefreshOnShow />
    <ShellData display={display} />
    {notice && <p role="status" className="m-0 mb-3 rounded-xl border border-line bg-surface p-4">{notice}</p>}
    <div className="-mt-2 mb-1 flex items-center justify-between">
      <button type="button" popoverTarget={eventsPopoverId}
        className="inline-flex min-h-11 cursor-pointer items-center gap-1 border-0 bg-transparent pr-3 text-sm font-extrabold text-text-2 hover:text-text">‹ Events</button>
      {canEdit && <Link href={eventEditPath(event.id)}
        className="inline-flex min-h-11 items-center px-2 text-sm font-bold text-hype no-underline hover:underline">Edit</Link>}
    </div>
    <EventHero event={event} timing={timing} now={now} canCreate={Boolean(config.action)}
      season={league?.season} standing={league && !league.incomplete ? league.standings.find(row => row.userId === access.userId) : undefined}
      counts={{ open: openCount, awaiting: awaiting.length, settled: settled.length }} />
    {league ? <div className="mt-5 grid gap-4">
      <LeagueStandings rows={league.standings} viewer={access.userId} displayPlayer={displayPlayer} incomplete={league.incomplete} />
      <LeagueMarkets league={league} event={event} markets={state.markets} />
    </div> : <div className="mt-5 grid gap-4">
      {showOpen &&
        <section id="event-open" aria-label="Open markets">
          <GroupTitle count={openCount} primary>{sectionLabels.open[1]}</GroupTitle>
          {openCount === 0 && <p className="rounded-xl border border-line bg-surface p-4 text-sm text-text-2">No markets yet.</p>}
          <div className={`grid items-start gap-3 ${open.length && parlays.length ? "min-[691px]:grid-cols-[minmax(0,1.86fr)_minmax(240px,1fr)] wide:gap-5" : ""}`}>
            {open.length > 0 && <div className={rows}>{open.map(entry => marketCard(entry, viewer, false, eventLayout))}</div>}
            {parlays.length > 0 && <section aria-label="Open parlays" className="grid min-w-0 gap-2 max-[690px]:-order-1">
              <h3 className="sr-only">Parlays</h3>
              {parlays.map(entry => marketCard(entry, viewer, false, eventLayout))}
            </section>}
          </div>
        </section>}
      {(awaiting.length > 0 || settled.length > 0) &&
        <div className={`grid gap-4 ${awaiting.length && settled.length ? "min-[691px]:grid-cols-2 wide:gap-5" : ""}`}>
          {awaiting.length > 0 && <section id="event-awaiting" aria-label="Awaiting result" className="min-w-0">
            <GroupTitle count={awaiting.length}>{sectionLabels.awaiting[1]}</GroupTitle>
            <div className={rows}>{awaiting.map(entry => marketCard(entry, viewer, false, eventLayout))}</div>
          </section>}
          {settled.length > 0 && <section id="event-settled" aria-label="Settled markets" className="min-w-0">
            <GroupTitle count={settled.length}>{sectionLabels.settled[1]}</GroupTitle>
            <ul className="m-0 list-none divide-y divide-line rounded-[14px] border border-line bg-surface p-0" role="list">
              {settled.map(market => <li key={market.id} className="event-market flex items-center justify-between gap-3 px-4 py-2">
                <div className="min-w-0">
                  <Link href={`/markets/${encodeURIComponent(market.id)}`}
                    className="flex min-h-11 items-center text-sm font-extrabold text-text no-underline wrap-anywhere hover:underline wide:min-h-6">{market.question}</Link>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-text-2">
                    <Player player={displayPlayer(market.creatorId)} cosmetics />
                    {market.settlement?.settledAt && <span className="font-mono text-[10px] font-bold">Settled {eventDate(market.settlement.settledAt)}</span>}
                  </div>
                </div>
                <strong className={`min-w-0 max-w-[42%] rounded-md px-2 py-1 text-right text-xs ${market.settlement?.status === "resolved"
                  ? "bg-yes-tint text-yes" : "bg-surface-2 text-text-2"}`}>
                  {market.settlement?.status === "resolved"
                    ? <span className="choice-name" title={market.settlement.winner}>{`${market.settlement.winner} won`}</span> : "Voided"}
                </strong>
              </li>)}
            </ul>
          </section>}
        </div>}
      {timing === "past" && !openCount && !awaiting.length && !settled.length &&
        <p className="rounded-xl border border-line bg-surface p-4 text-sm text-text-2">No markets.</p>}
    </div>}
  </PageMain>;
}
