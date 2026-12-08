import { DEFAULT_ALLOWANCE, positions } from "@monyo-markets/contract";
import type { PromoSlide } from "@monyo-markets/contract";
import { ANNOUNCEMENT_COOKIE, CREATE_PATH, createActionForm, DISMISS_ANNOUNCEMENT_PATH, renderLobbyMarkets } from "@monyo-markets/site-server";
import { Suspense } from "react";
import type { ReactNode } from "react";
import { Coin, featuredMarket, marketCard } from "./lobby-cards.tsx";
import { MarketFilters } from "./lobby-controls.tsx";
import { readSitePage } from "../../site-page-request.ts";
import { RefreshOnShow } from "../refresh-on-show.tsx";
import { ShellData } from "../site-frame.tsx";
import { TermInfo } from "./term-info.tsx";
import { PageMain } from "./page-main.tsx";
import { PromoCarousel } from "./promo-carousel.tsx";

export const metadata = { title: "Markets · Monyo Markets" };

const promo = "relative flex min-h-[114px] min-w-0 flex-col justify-center overflow-hidden rounded-[16px] px-4 py-3.5 text-white no-underline [box-shadow:0_10px_26px_rgba(70,20,160,.22)] max-[600px]:p-3";
const promoLink = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hype hover:[&_strong]:underline";
const promoBig = "relative z-1 mt-1.5 text-[23px] leading-none font-black tracking-[-.02em] uppercase italic wrap-anywhere [text-shadow:0_2px_14px_rgba(0,0,0,.25)] max-[600px]:text-[20px] wide:text-[25px]";
const promoText = "relative z-1 mt-1.5 text-[12.5px] opacity-92 wrap-anywhere max-[600px]:text-[11.5px]";
const promoKicker = "inline-flex items-center gap-1.5 text-[10.5px] font-black tracking-[.18em] uppercase opacity-95 wrap-anywhere max-[600px]:text-[9px] max-[600px]:tracking-[.12em] [&_.i]:size-[15px]";
const coin = "absolute size-11 rounded-[50%] bg-promo-coin [box-shadow:inset_0_0_0_2px_#e0a000,0_6px_14px_rgba(0,0,0,.3)]";

function promoSlides(promos: PromoSlide[]) {
  const builtIn = [
    { label: "Weekly drop", headline: `+${DEFAULT_ALLOWANCE.amount} credits`,
      line: `Every ${DEFAULT_ALLOWANCE.period.replace(/ly$/, "")}. On the house.`,
      href: "/faq#weekly-drop", background: "bg-promo-drop" },
    { label: "Bust protection", headline: "Broke? Reset to 500", line: "Under 50 credits, once a month",
      href: "/me#bankruptcy", background: "bg-promo-bust" },
    { label: "FAQ", headline: "New here? Start here", line: "Learn how markets work.",
      href: "/faq", background: "bg-[#263b87]" },
  ];
  return [
    ...builtIn.map(({ label, headline, line, href, background }, index) => {
      const weekly = index === 0;
      return { label, card: <a data-promo-card="" href={href} className={`${promo} ${promoLink} ${background}`}>
        <span className={promoKicker}>{weekly && <Coin />}{label}</span>
        <strong className={promoBig}>{headline}</strong>
        <span className={promoText}>{line}</span>
        {weekly && <span className={["absolute top-1/2 right-3 h-[84px] w-[92px] [transform:translateY(-50%)]",
          "max-[600px]:-top-1 max-[600px]:-right-1.5 max-[600px]:origin-top-right max-[600px]:[transform:scale(.5)]"].join(" ")} aria-hidden="true">
          <i className={`${coin} top-0 right-0`} /><i className={`${coin} top-5 right-[30px]`} /><i className={`${coin} top-[38px] right-1`} />
        </span>}
      </a> };
    }),
    ...promos.map(({ kicker, headline, line }) => ({ label: kicker, card: <div data-promo-card="" className={`${promo} bg-[#263b87]`}>
      <span className={promoKicker}>{kicker}</span>
      <strong className={promoBig}>{headline}</strong>
      <span className={promoText}>{line}</span>
    </div> })),
  ];
}

const boardEmpty = ["board-empty p-4 group-has-[#filter-all:checked]/lobby:group-has-[.mkt]/board:hidden",
  "group-has-[#filter-live:checked]/lobby:group-has-[.mkt:not(.is-locked)]/board:hidden",
  "group-has-[#filter-soon:checked]/lobby:group-has-[.mkt.is-soon]/board:hidden",
  "group-has-[#filter-locked:checked]/lobby:group-has-[.mkt.is-locked]/board:hidden"].join(" ");

function LobbyContent({ announcement, featured, summary, filters, create, children, promos }: {
  promos?: PromoSlide[]; announcement?: ReactNode; featured?: ReactNode; summary?: ReactNode; filters?: ReactNode; create?: boolean; children: ReactNode;
}) {
  return <>
    {announcement}
    <section className={`mb-1 block ${featured ? "wide:grid wide:gap-5 wide:max-[1100px]:grid-cols-[minmax(0,1fr)_290px] min-[1100px]:grid-cols-[minmax(0,1fr)_372px]" : ""}`}>
      {featured}
      {promos && <PromoCarousel slides={promoSlides(promos)} />}
    </section>
    <section className="lobby group/lobby" aria-labelledby="lobby-heading">
      <div className="mt-5 mb-3 flex flex-col gap-3 wide:mt-7 wide:mb-3.5 wide:flex-row wide:items-end wide:justify-between">
        <div><h1 className="h1" id="lobby-heading">Markets</h1>{summary}</div><div className="flex flex-wrap items-center gap-2">
          {filters}
          {create && <a className="btn btn-ghost" href={CREATE_PATH}>+ Create market</a>}
        </div>
      </div>
      <div className={["group/board flex flex-col gap-3 not-has-[.mkt]:min-h-[54px] wide:gap-0 wide:overflow-hidden wide:rounded-[18px] wide:border",
        "wide:border-line wide:bg-surface wide:[box-shadow:var(--shadow)] wide:max-[1100px]:[--board-cols:136px_minmax(0,1fr)_260px_136px]",
        "min-[1100px]:[--board-cols:172px_minmax(0,1fr)_320px_164px]"].join(" ")}>
        <div className={["hidden wide:grid wide:grid-cols-(--board-cols) wide:gap-x-[18px] wide:border-b wide:border-line wide:bg-surface-2",
          "wide:py-[11px] wide:pr-5 wide:pl-6 wide:text-[11px] wide:font-black wide:tracking-[.12em] wide:text-text-3 wide:uppercase"].join(" ")}>
          <span>Status</span><span>Market</span><span>Odds{filters && <TermInfo term="price" />}</span><span className="text-center">Action</span>
        </div>
        {children}
      </div>
    </section>
  </>;
}

async function MarketList() {
  const request = await readSitePage();
  if ("error" in request) throw request.error;
  const { access, config, state, now, candidates, display } = request;
  if (!state) return <ShellData display={display} />;
  const viewer = {
    id: access.userId, profiles: access.directory.profiles, workspaceUrl: config.slackWorkspaceUrl, now, canTrade: Boolean(config.action),
    holdings: new Map(positions(state, access.userId, now).map(holding => [holding.marketId, holding])),
  };
  const { cards, featured, notice } = renderLobbyMarkets(state, now,
    (id, error) => console.error("Lobby market render failed", id, error),
    (entry, mostActive) => marketCard(entry, viewer, mostActive), entry => featuredMarket(entry, viewer), candidates);
  const { announcement } = state;
  const banner = announcement && announcement.id !== access.cookies.get(ANNOUNCEMENT_COOKIE) &&
    <form className={["announcement mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[10px] border border-line",
      "bg-surface-2 px-3 py-[5px] text-text wrap-anywhere"].join(" ")} method="post" action={DISMISS_ANNOUNCEMENT_PATH}>
      <span>{announcement.text}</span>
      <input type="hidden" name="csrf" value={createActionForm(config).token(access.session)} />
      <input type="hidden" name="id" value={announcement.id} />
      <button className="min-h-11 cursor-pointer rounded-[8px] border border-line bg-surface px-2.5 py-0 text-text wide:min-h-[26px]" type="submit">Dismiss</button>
    </form>;
  const openCount = candidates.filter(({ status }) => status !== "locked").length;
  const lockedCount = candidates.length - openCount;
  return <><ShellData display={display} />
    <LobbyContent promos={state.promos ?? []} announcement={banner} featured={featured} create={Boolean(config.action)} filters={<MarketFilters counts={{
      all: candidates.length, live: openCount, soon: candidates.filter(({ status }) => status === "soon").length,
      locked: lockedCount,
    }} />} summary={<>
      <p className="sub"><span className="live-dot size-2 rounded-[50%] bg-live [box-shadow:0_0_10px_var(--live)]" />{`${openCount} live · ${lockedCount} awaiting result`}</p>
      {notice && <p className="sub">{notice}</p>}
    </>}>
      {cards.map(({ markup }) => markup)}
      <p className={boardEmpty}>No markets</p>
    </LobbyContent>
  </>;
}

export default function HomePage() {
  return <PageMain id="lobby-shell">
    <RefreshOnShow />
    <noscript>{promoSlides([])[0].card}</noscript>
    <Suspense fallback={<LobbyContent><p className={boardEmpty}>Loading markets…</p></LobbyContent>}>
      <MarketList />
    </Suspense>
  </PageMain>;
}
