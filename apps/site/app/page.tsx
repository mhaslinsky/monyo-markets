import { activeTheme, getEntry, number, positions } from "@monyo-markets/contract";
import type { SiteTheme } from "@monyo-markets/contract";
import { ANNOUNCEMENT_COOKIE, createActionForm, DISMISS_ANNOUNCEMENT_PATH, renderLobbyMarkets } from "@monyo-markets/site-server";
import { headers } from "next/headers";
import { cache, Suspense } from "react";
import type { ReactNode } from "react";
import { protectedSession } from "../auth.ts";
import { readSiteConfig } from "../config.ts";
import { readState } from "../snapshots.ts";
import { avatar, Coin, featuredMarket, Icon, marketCard } from "./lobby-cards.tsx";
import { MarketFilters, OddsTicker } from "./lobby-controls.tsx";
import styles from "./market-shell.module.css";

export const metadata = { title: "Markets · Monyo Markets" };
const tabs = [
  ["markets", "Markets", "/"], ["results", "Results", "/results"],
  ["leaderboard", "Leaderboard", "/leaderboard"], ["me", "Me", "/me"],
] as const;

const readLobbySnapshot = cache(async () => {
  const state = await readState();
  return { state, now: Date.now() };
});

const loadingBalance = <span className="wallet"><Coin /> <span className="wallet-u">Loading balance</span></span>;

function Navigation({ mobile = false, openCount }: { mobile?: boolean; openCount: number }) {
  return <nav className={mobile ? "tabbar" : "mainnav"} aria-label="Main">
    {tabs.map(([name, label, path]) => <a key={name} href={path}
      className={`${mobile ? "tab" : "nav-a"}${name === "markets" ? " is-on" : ""}`}
      aria-current={name === "markets" ? "page" : undefined}>
      {mobile && <Icon name={name} />}<span>{label}</span>
      {name === "markets" && openCount > 0 && <b className={mobile ? "tab-badge" : "nav-badge"}>{openCount}</b>}
    </a>)}
  </nav>;
}

async function Balance() {
  const access = protectedSession(await headers());
  if (access.refusal) return null;
  const { state } = await readLobbySnapshot();
  const balance = getEntry(state.players, access.userId)?.balance ?? 1000;
  return <a className="wallet" href="/me"><Coin /><span className="wallet-n">{number.format(balance)}</span>
    <span className="wallet-u">credits</span>{avatar(access.userId, access.directory.profiles, true)}</a>;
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
    balance={<Suspense fallback={loadingBalance}><Balance /></Suspense>} ticker={<OddsTicker entries={entries} />}>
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

function LobbyShell({ theme, openCount = 0, balance = loadingBalance, ticker = <OddsTicker />, children }: {
  theme?: SiteTheme; openCount?: number; balance?: ReactNode; ticker?: ReactNode; children: ReactNode;
}) {
  const snow = theme?.decoration === "snow" || theme?.decoration === "light-snow";
  return <div className={`p-markets ${styles.shell}`} id="lobby-shell" data-theme={theme?.name}>
    {theme && <div className={`theme-fx theme-fx-${theme.name}`} aria-hidden="true">{snow && <span className="snow-layer" />}</div>}
    <header className="top">
      <div className="wrap bar-top">
        <a className="brand" href="/" aria-label="Monyo Markets home">
          <span className="brand-mark" aria-hidden="true"><b>M</b></span>
          <span className="brand-word"><span>MONYO</span><em>MARKETS</em></span>
        </a>
        <Navigation openCount={openCount} />
        {balance}
      </div>
      {ticker}
    </header>
    <main className="wrap main">{children}</main>
    <Navigation mobile openCount={openCount} />
  </div>;
}

export default function HomePage() {
  return <Suspense fallback={
    <LobbyShell><LobbyContent><p className="board-empty">Loading markets…</p></LobbyContent></LobbyShell>
  }>
    <MarketList />
  </Suspense>;
}
