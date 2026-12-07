import { activeTheme, getEntry, positions } from "@monyo-markets/contract";
import type { SiteTheme } from "@monyo-markets/contract";
import { ANNOUNCEMENT_COOKIE, createActionForm, DISMISS_ANNOUNCEMENT_PATH, renderLobbyMarkets } from "@monyo-markets/site-server";
import { headers } from "next/headers";
import { cache, Suspense } from "react";
import type { ReactNode } from "react";
import { protectedSession } from "../auth.ts";
import { readSiteConfig } from "../config.ts";
import { readState } from "../snapshots.ts";
import { avatar, Coin, featuredMarket, marketCard } from "./lobby-cards.tsx";
import { MarketFilters } from "./lobby-controls.tsx";
import { LoadingWallet, OddsTicker, SiteShell, Wallet } from "./site-chrome.tsx";

export const metadata = { title: "Markets · Monyo Markets" };

const readLobbySnapshot = cache(async () => {
  const state = await readState();
  return { state, now: Date.now() };
});

async function Balance() {
  const access = protectedSession(await headers());
  if (access.refusal) return null;
  const { state } = await readLobbySnapshot();
  const balance = getEntry(state.players, access.userId)?.balance ?? 1000;
  return <Wallet balance={balance} avatar={avatar(access.userId, access.directory.profiles, true)} />;
}

const promo = "relative flex min-w-0 flex-[1_1_0] flex-col justify-center overflow-hidden rounded-[16px] px-4 py-3.5 text-white no-underline [box-shadow:0_10px_26px_rgba(70,20,160,.22)] max-[600px]:p-3 wide:min-w-auto";
const promoBig = "relative z-1 mt-1.5 leading-none font-black tracking-[-.02em] uppercase italic [text-shadow:0_2px_14px_rgba(0,0,0,.25)]";
const promoText = "relative z-1 mt-1.5 max-w-[78%] text-[12.5px] opacity-92 max-[600px]:max-w-none max-[600px]:text-[11.5px]";
const promoKicker = "inline-flex items-center gap-1.5 text-[10.5px] font-black tracking-[.18em] uppercase opacity-95 max-[600px]:text-[9px] max-[600px]:tracking-[.12em] [&_.i]:size-[15px]";
const coin = "absolute size-11 rounded-[50%] bg-promo-coin [box-shadow:inset_0_0_0_2px_#e0a000,0_6px_14px_rgba(0,0,0,.3)]";
const boardEmpty = ["board-empty p-4 group-has-[#filter-all:checked]/lobby:group-has-[.mkt]/board:hidden",
  "group-has-[#filter-live:checked]/lobby:group-has-[.mkt:not(.is-locked)]/board:hidden",
  "group-has-[#filter-soon:checked]/lobby:group-has-[.mkt.is-soon]/board:hidden",
  "group-has-[#filter-locked:checked]/lobby:group-has-[.mkt.is-locked]/board:hidden"].join(" ");

function LobbyContent({ announcement, featured, summary, filters, children }: {
  announcement?: ReactNode; featured?: ReactNode; summary?: ReactNode; filters?: ReactNode; children: ReactNode;
}) {
  return <>
    {announcement}
    <section className={`mb-1 block ${featured ? "wide:grid wide:gap-5 wide:max-[1100px]:grid-cols-[minmax(0,1fr)_290px] min-[1100px]:grid-cols-[minmax(0,1fr)_372px]" : ""}`}>
      {featured}
      <div className={`flex gap-2 wide:gap-3.5 ${featured ? "wide:flex-col" : ""}`} aria-label="Credits">
        <div className={`${promo} min-h-[114px] bg-promo-drop max-[600px]:flex-[.9_1_0] ${featured ? "wide:min-h-0" : "wide:min-h-[104px]"}`}>
          <span className={promoKicker}><Coin />Weekly drop</span>
          <span className={`${promoBig} text-[length:clamp(17px,5.2vw,21px)] max-[600px]:max-w-[104px] max-[600px]:text-[20px] wide:text-[30px]`}>+100 credits</span><span className={promoText}>Every week. On the house.</span>
          <span className={["absolute top-1/2 right-3 h-[84px] w-[92px] [transform:translateY(-50%)]",
            "max-[600px]:-top-1 max-[600px]:-right-1.5 max-[600px]:origin-top-right max-[600px]:[transform:scale(.5)]"].join(" ")} aria-hidden="true">
            <i className={`${coin} top-0 right-0`} /><i className={`${coin} top-5 right-[30px]`} /><i className={`${coin} top-[38px] right-1`} />
          </span>
        </div>
        <div className={`${promo} min-h-[114px] bg-promo-bust ${featured ? "wide:min-h-0" : "wide:min-h-[104px]"}`}>
          <span className={promoKicker}>Bust protection</span><span className={`${promoBig} text-[23px] max-[600px]:text-[17px] wide:text-[25px]`}>Broke? Reset to 500</span>
          <span className={promoText}>Under 50 credits, once a month</span>
        </div>
      </div>
    </section>
    <section className="lobby group/lobby" aria-labelledby="lobby-heading">
      <div className="mt-5 mb-3 flex flex-col gap-3 wide:mt-7 wide:mb-3.5 wide:flex-row wide:items-end wide:justify-between">
        <div><h1 className="h1" id="lobby-heading">Markets</h1>{summary}</div>{filters}
      </div>
      <div className={["group/board flex flex-col gap-3 not-has-[.mkt]:min-h-[54px] wide:gap-0 wide:overflow-hidden wide:rounded-[18px] wide:border",
        "wide:border-line wide:bg-surface wide:[box-shadow:var(--shadow)] wide:max-[1100px]:[--board-cols:136px_minmax(0,1fr)_260px_136px]",
        "min-[1100px]:[--board-cols:172px_minmax(0,1fr)_320px_164px]"].join(" ")}>
        <div className={["hidden wide:grid wide:grid-cols-(--board-cols) wide:gap-x-[18px] wide:border-b wide:border-line wide:bg-surface-2",
          "wide:py-[11px] wide:pr-5 wide:pl-6 wide:text-[11px] wide:font-black wide:tracking-[.12em] wide:text-text-3 wide:uppercase"].join(" ")} aria-hidden="true">
          <span>Status</span><span>Market</span><span>Odds</span><span className="text-center">Action</span>
        </div>
        {children}
      </div>
    </section>
    <form className="sign-out" method="post" action="/auth/logout"><button>Sign out</button></form>
  </>;
}

async function MarketList() {
  const incoming = await headers();
  const config = readSiteConfig();
  const access = protectedSession(incoming, config);
  if (access.refusal) return null;
  const { state, now } = await readLobbySnapshot();
  const viewer = {
    id: access.userId, profiles: access.directory.profiles, workspaceUrl: config.slackWorkspaceUrl, now,
    holdings: new Map(positions(state, access.userId, now).map(holding => [holding.marketId, holding])),
  };
  const { candidates, cards, entries, featured, notice } = renderLobbyMarkets(state, now,
    (id, error) => console.error("Lobby market render failed", id, error),
    (entry, mostActive) => marketCard(entry, viewer, mostActive), entry => featuredMarket(entry, viewer));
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
  return <LobbyShell theme={activeTheme(now, state.themeOverride)} openCount={openCount}
    balance={<Suspense fallback={<LoadingWallet />}><Balance /></Suspense>} ticker={<OddsTicker entries={entries} />}>
    <LobbyContent announcement={banner} featured={featured} filters={<MarketFilters counts={{
      all: candidates.length, live: openCount, soon: candidates.filter(({ status }) => status === "soon").length,
      locked: lockedCount,
    }} />} summary={<>
      <p className="sub"><span className="live-dot size-2 rounded-[50%] bg-live [box-shadow:0_0_10px_var(--live)]" />{`${openCount} live · ${lockedCount} awaiting result`}</p>
      {notice && <p className="sub">{notice}</p>}
    </>}>
      {cards.map(({ markup }) => markup)}
      <p className={boardEmpty}>No markets</p>
    </LobbyContent>
  </LobbyShell>;
}

function LobbyShell({ theme, openCount = 0, balance = <LoadingWallet />, ticker = <OddsTicker />, children }: {
  theme?: SiteTheme; openCount?: number; balance?: ReactNode; ticker?: ReactNode; children: ReactNode;
}) {
  return <SiteShell page="p-markets" id="lobby-shell" theme={theme} current="markets" openCount={openCount}
    wallet={balance} ticker={ticker}>{children}</SiteShell>;
}

export default function HomePage() {
  return <Suspense fallback={
    <LobbyShell><LobbyContent><p className={boardEmpty}>Loading markets…</p></LobbyContent></LobbyShell>
  }>
    <MarketList />
  </Suspense>;
}
