import { positions } from "@monyo-markets/contract";
import type { PromoSlide } from "@monyo-markets/contract";
import { lobbyEventDisplay, lobbyFilters } from "@monyo-markets/contract/lobby-display";
import type { LobbyQuery } from "@monyo-markets/contract/lobby-display";
import { ANNOUNCEMENT_COOKIE, CREATE_PATH, createActionForm, DISMISS_ANNOUNCEMENT_PATH, renderLobbyMarkets } from "@monyo-markets/site-server";
import { Suspense } from "react";
import type { ReactNode } from "react";
import { InstallCard } from "./install-card.tsx";
import { featuredMarket, marketCard } from "./lobby-cards.tsx";
import { EventFilterSummary, MarketFilters, StatusRadios } from "./lobby-controls.tsx";
import { readSitePage } from "../../site-page-request.ts";
import { RefreshOnShow } from "../refresh-on-show.tsx";
import { ShellData } from "../site-frame.tsx";
import { TermInfo } from "./term-info.tsx";
import { PageMain } from "./page-main.tsx";
import { PromoCarousel } from "./promo-carousel.tsx";
import { promoSlides } from "./promo-cards.tsx";
import { UpcomingEvents } from "./upcoming-events.tsx";

export const metadata = { title: "Markets · Monyo Markets" };

const boardEmpty = "board-empty p-4";
const radioBoardEmpty = [boardEmpty, "group-has-[#filter-all:checked]/lobby:group-has-[.mkt]/board:hidden",
  "group-has-[#filter-live:checked]/lobby:group-has-[.mkt:not(.is-locked)]/board:hidden",
  "group-has-[#filter-soon:checked]/lobby:group-has-[.mkt.is-soon]/board:hidden",
  "group-has-[#filter-locked:checked]/lobby:group-has-[.mkt.is-locked]/board:hidden"].join(" ");

function LobbyContent({ announcement, featured, upcoming, summary, filters, radios, create, children, promos }: {
  promos?: PromoSlide[]; announcement?: ReactNode; featured?: ReactNode; upcoming?: ReactNode;
  summary?: ReactNode; filters?: ReactNode; radios?: ReactNode; create?: boolean; children: ReactNode;
}) {
  const carousel = promos && <PromoCarousel slides={promoSlides(promos)} stretch={Boolean(featured && !upcoming)} />;
  const stage = featured || upcoming || carousel;
  const stageLayout = upcoming ? "wide:grid-cols-[minmax(0,1.82fr)_minmax(0,1fr)]"
    : "wide:max-[1100px]:grid-cols-[minmax(0,1fr)_290px] min-[1100px]:grid-cols-[minmax(0,1fr)_372px]";
  const createLink = create && <a className={filters ? "btn btn-ghost max-wide:px-3! max-wide:text-xs!" : "btn btn-ghost"} href={CREATE_PATH}>+ Create market</a>;
  const heading = <div><h1 className="h1" id="lobby-heading">Markets</h1>{summary}</div>;
  return <>
    {announcement}
    {(stage || !filters) && <section className={filters
      ? `mb-1 grid gap-2.5 [&>.feature]:mb-0 wide:gap-[18px] ${featured ? stageLayout : ""}`
      : `mb-1 block ${featured ? `wide:grid wide:gap-5 ${stageLayout}` : ""}`}>
      {featured}{upcoming ?? carousel}
    </section>}
    <section className="lobby group/lobby" aria-labelledby="lobby-heading">
      {filters ? <div className={`mb-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 wide:mb-3 ${stage ? "mt-5" : "mt-1"}`}>
        {heading}{createLink}
      </div> : <div className="mt-5 mb-3 flex flex-col gap-3 wide:mt-7 wide:mb-3.5 wide:flex-row wide:items-end wide:justify-between">
        {heading}<div className="flex flex-wrap items-center gap-2">{radios}{createLink}</div>
      </div>}
      {filters}
      <div className={["group/board flex flex-col gap-3 not-has-[.mkt]:min-h-[54px] wide:gap-0 wide:overflow-hidden wide:rounded-[18px] wide:border",
        "wide:border-line wide:bg-surface wide:[box-shadow:var(--shadow)] wide:max-[1100px]:[--board-cols:136px_minmax(0,1fr)_260px_136px]",
        "min-[1100px]:[--board-cols:172px_minmax(0,1fr)_320px_164px]"].join(" ")}>
        <div className={["hidden wide:grid wide:grid-cols-(--board-cols) wide:gap-x-[18px] wide:border-b wide:border-line wide:bg-surface-2",
          "wide:py-[11px] wide:pr-5 wide:pl-6 wide:text-[11px] wide:font-black wide:tracking-[.12em] wide:text-text-3 wide:uppercase"].join(" ")}>
          <span>Status</span><span>Market</span><span>Odds{(filters || radios) && <TermInfo term="price" />}</span><span className="text-center">Action</span>
        </div>
        {children}
      </div>
    </section>
    {upcoming && carousel && <div className="mt-4">{carousel}</div>}
  </>;
}

async function MarketList({ searchParams }: { searchParams: Promise<LobbyQuery> }) {
  const request = await readSitePage();
  if ("error" in request) throw request.error;
  const { access, config, state, now, candidates, display, displayPlayer } = request;
  if (!state) return <ShellData display={display} />;
  const { groups, upcoming } = lobbyEventDisplay(display.events, now);
  const hasEvents = groups.length > 0;
  const filters = lobbyFilters(state, candidates, hasEvents ? await searchParams : {});
  const viewer = {
    id: access.userId, displayPlayer, workspaceUrl: config.slackWorkspaceUrl, now, canTrade: Boolean(config.action),
    holdings: new Map(positions(state, access.userId, now).map(holding => [holding.marketId, holding])),
  };
  const { cards, featured, notice } = renderLobbyMarkets(state, now,
    (id, error) => console.error("Lobby market render failed", id, error),
    (entry, mostActive) => marketCard(entry, viewer, mostActive),
    filters.selected ? undefined : entry => featuredMarket(entry, viewer), filters.candidates);
  const shown = cards.filter(({ entry }) => filters.matches(entry));
  const { announcement } = state;
  const banner = announcement && announcement.id !== access.cookies.get(ANNOUNCEMENT_COOKIE) &&
    <form className={["announcement mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[10px] border border-line",
      "bg-surface-2 px-3 py-[5px] text-text wrap-anywhere"].join(" ")} method="post" action={DISMISS_ANNOUNCEMENT_PATH}>
      <span>{announcement.text}</span>
      <input type="hidden" name="csrf" value={createActionForm(config).token(access.session)} />
      <input type="hidden" name="id" value={announcement.id} />
      <button className="min-h-11 cursor-pointer rounded-[8px] border border-line bg-surface px-2.5 py-0 text-text wide:min-h-[26px]" type="submit">Dismiss</button>
    </form>;
  return <><ShellData display={display} />
    <LobbyContent promos={filters.selected ? undefined : state.promos ?? []} announcement={<>{banner}<InstallCard /></>} featured={featured}
      upcoming={!filters.selected && upcoming.length > 0 ? <UpcomingEvents items={upcoming} /> : undefined}
      create={Boolean(config.action)} radios={!hasEvents && <StatusRadios counts={filters.counts} />} filters={hasEvents && <>
        <MarketFilters filters={filters} groups={groups} />
        {filters.selected && <EventFilterSummary event={filters.selected} status={filters.status} count={shown.length} />}
      </>} summary={<>
      <p className={hasEvents ? "sub mt-1! text-[13px]! max-wide:text-[11px]!" : "sub"}><span className="live-dot size-2 rounded-[50%] bg-live [box-shadow:0_0_10px_var(--live)]" />{`${filters.counts.live} live · ${filters.counts.locked} awaiting result`}</p>
      {notice && <p className="sub">{notice}</p>}
    </>}>
      {shown.map(({ markup }) => markup)}
      {hasEvents
        ? shown.length === 0 && <p className={boardEmpty}>{filters.selected || filters.status !== "all" ? "No markets match these filters." : "No markets"}</p>
        : <p className={radioBoardEmpty}>No markets</p>}
    </LobbyContent>
  </>;
}

export default function HomePage({ searchParams }: { searchParams: Promise<LobbyQuery> }) {
  return <PageMain id="lobby-shell">
    <RefreshOnShow />
    <Suspense fallback={<LobbyContent><p className={radioBoardEmpty}>Loading markets…</p></LobbyContent>}>
      <MarketList searchParams={searchParams} />
    </Suspense>
  </PageMain>;
}
