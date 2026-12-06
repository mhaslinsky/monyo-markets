import { activeTheme, getEntry, number, positions } from "@monyo-markets/contract";
import type { SiteTheme } from "@monyo-markets/contract";
import { ANNOUNCEMENT_COOKIE, createActionForm, DISMISS_ANNOUNCEMENT_PATH, renderLobbyMarkets } from "@monyo-markets/site-server";
import { headers } from "next/headers";
import { Suspense } from "react";
import type { ReactNode } from "react";
import { protectedSession } from "../auth.ts";
import { readSiteConfig } from "../config.ts";
import { readState } from "../snapshots.ts";
import { avatar, Coin, featuredMarket, Icon, marketCard } from "./lobby-cards.tsx";
import styles from "./market-shell.module.css";

export const metadata = { title: "Markets · Monyo Markets" };
const tabs = [
  ["markets", "Markets", "/"], ["results", "Results", "/results"],
  ["leaderboard", "Leaderboard", "/leaderboard"], ["me", "Me", "/me"],
] as const;

function Navigation({ mobile = false }: { mobile?: boolean }) {
  return <nav className={mobile ? "tabbar" : "mainnav"} aria-label="Main">
    {tabs.map(([name, label, path]) => <a key={name} href={path}
      className={`${mobile ? "tab" : "nav-a"}${name === "markets" ? " is-on" : ""}`}
      aria-current={name === "markets" ? "page" : undefined}>
      {mobile && <Icon name={name} />}<span>{label}</span>
    </a>)}
  </nav>;
}

async function Balance() {
  const access = protectedSession(await headers());
  if (access.refusal) return null;
  const state = await readState();
  const balance = getEntry(state.players, access.userId)?.balance ?? 1000;
  return <a className="wallet" href="/me"><Coin /><span className="wallet-n">{number.format(balance)}</span>
    <span className="wallet-u">credits</span>{avatar(access.userId, access.directory.profiles, true)}</a>;
}

function LobbyContent({ theme, announcement, featured, summary, children }: {
  theme?: SiteTheme; announcement?: ReactNode; featured?: ReactNode; summary?: ReactNode; children: ReactNode;
}) {
  const snow = theme?.decoration === "snow" || theme?.decoration === "light-snow";
  return <div className="p-markets" data-theme={theme?.name}>
    {theme && <div className={`theme-fx theme-fx-${theme.name}`} aria-hidden="true">{snow && <span className="snow-layer" />}</div>}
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
      <div className="sec-head"><div><h1 className="h1" id="lobby-heading">Markets</h1>{summary}</div></div>
      <div className="board">
        <div className="board-head" aria-hidden="true"><span>Status</span><span>Market</span><span>Odds</span><span>Action</span></div>
        {children}
      </div>
    </section>
    <form className="sign-out" method="post" action="/auth/logout"><button>Sign out</button></form>
  </div>;
}

async function MarketList() {
  const incoming = await headers();
  const config = readSiteConfig();
  const access = protectedSession(incoming, config);
  if (access.refusal) return null;
  const state = await readState();
  const now = Date.now();
  const viewer = {
    id: access.userId, profiles: access.directory.profiles, workspaceUrl: config.slackWorkspaceUrl, now,
    holdings: new Map(positions(state, access.userId, now).map(holding => [holding.marketId, holding])),
  };
  const { cards, open, featured, notice } = renderLobbyMarkets(state, now,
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
  return <LobbyContent theme={activeTheme(now, state.themeOverride)} announcement={banner} featured={featured} summary={<>
    <p className="sub"><span className="live-dot" />{`${open.length} live · ${cards.length - open.length} awaiting result`}</p>
    {notice && <p className="sub">{notice}</p>}
  </>}>
    {cards.length ? cards.map(({ markup }) => markup) : <p className="board-empty">No markets</p>}
  </LobbyContent>;
}

export default function HomePage() {
  return <div className={`p-markets ${styles.shell}`} id="lobby-shell">
    <header className="top">
      <div className="wrap bar-top">
        <a className="brand" href="/" aria-label="Monyo Markets home">
          <span className="brand-mark" aria-hidden="true"><b>M</b></span>
          <span className="brand-word"><span>MONYO</span><em>MARKETS</em></span>
        </a>
        <Navigation />
        <Suspense fallback={<span className="wallet"><Coin /> <span className="wallet-u">Loading balance</span></span>}>
          <Balance />
        </Suspense>
      </div>
      <div className="ticker" aria-label="Current odds">
        <span className="ticker-label"><span className="dot" />Odds</span>
        <div className="ticker-viewport" />
      </div>
    </header>
    <main className="wrap main">
      <Suspense fallback={<LobbyContent><p className="board-empty">Loading markets…</p></LobbyContent>}>
        <MarketList />
      </Suspense>
    </main>
    <Navigation mobile />
  </div>;
}
