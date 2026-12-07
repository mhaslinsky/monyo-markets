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

function LobbyContent({ announcement, featured, summary, filters, children }: {
  announcement?: ReactNode; featured?: ReactNode; summary?: ReactNode; filters?: ReactNode; children: ReactNode;
}) {
  return <>
    {announcement}
    <section className={`lobby-hero${featured ? " has-feature" : ""}`}>
      {featured}
      <div className="promos" aria-label="Credits">
        <div className="promo promo-drop">
          <span className="promo-kicker"><Coin />Weekly drop</span>
          <span className="promo-big">+100 credits</span><span className="promo-sub">Every week. On the house.</span>
          <span className="promo-art" aria-hidden="true"><i /><i /><i /></span>
        </div>
        <div className="promo promo-bust">
          <span className="promo-kicker">Bust protection</span><span className="promo-big">Broke? Reset to 500</span>
          <span className="promo-sub">Under 50 credits, once a month</span>
        </div>
      </div>
    </section>
    <section className="lobby" aria-labelledby="lobby-heading">
      <div className="sec-head"><div><h1 className="h1" id="lobby-heading">Markets</h1>{summary}</div>{filters}</div>
      <div className="board">
        <div className="board-head" aria-hidden="true"><span>Status</span><span>Market</span><span>Odds</span><span>Action</span></div>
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
    <form className="announcement" method="post" action={DISMISS_ANNOUNCEMENT_PATH}>
      <span>{announcement.text}</span>
      <input type="hidden" name="csrf" value={createActionForm(config).token(access.session)} />
      <input type="hidden" name="id" value={announcement.id} />
      <button type="submit">Dismiss</button>
    </form>;
  const openCount = candidates.filter(({ status }) => status !== "locked").length;
  const lockedCount = candidates.length - openCount;
  return <LobbyShell theme={activeTheme(now, state.themeOverride)} openCount={openCount}
    balance={<Suspense fallback={<LoadingWallet />}><Balance /></Suspense>} ticker={<OddsTicker entries={entries} />}>
    <LobbyContent announcement={banner} featured={featured} filters={<MarketFilters counts={{
      all: candidates.length, live: openCount, soon: candidates.filter(({ status }) => status === "soon").length,
      locked: lockedCount,
    }} />} summary={<>
      <p className="sub"><span className="live-dot" />{`${openCount} live · ${lockedCount} awaiting result`}</p>
      {notice && <p className="sub">{notice}</p>}
    </>}>
      {cards.map(({ markup }) => markup)}
      <p className="board-empty">No markets</p>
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
    <LobbyShell><LobbyContent><p className="board-empty">Loading markets…</p></LobbyContent></LobbyShell>
  }>
    <MarketList />
  </Suspense>;
}
