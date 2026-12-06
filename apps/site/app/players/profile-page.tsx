import { activeTheme, getEntry, number } from "@monyo-markets/contract";
import type { LobbyMarket, SiteTheme } from "@monyo-markets/contract";
import { openPositionRows, playerCardValues, profileView, startingBalance } from "@monyo-markets/contract/profile-view";
import { headers } from "next/headers";
import { connection } from "next/server.js";
import { cache, Suspense } from "react";
import type { ReactNode } from "react";
import { protectedSession } from "../../auth.ts";
import { currentSiteRequest } from "../../instrumentation-node.ts";
import { avatar, Coin, Icon } from "../lobby-cards.tsx";
import { OddsTicker } from "../lobby-controls.tsx";
import styles from "../market-shell.module.css";
import { History, OpenPositions, PlayerCard } from "./profile-content.tsx";

const tabs = [
  ["markets", "Markets", "/"], ["results", "Results", "/results"],
  ["leaderboard", "Leaderboard", "/leaderboard"], ["me", "Me", "/me"],
] as const;

const readProfile = cache(async () => {
  const access = protectedSession(await headers());
  if (access.refusal) return undefined;
  await connection();
  const profile = currentSiteRequest()?.profile;
  if (!profile || profile.viewer !== access.userId) throw new Error("Missing profile snapshot checked by proxy");
  return { ...profile, profiles: access.directory.profiles, now: Date.now() };
});

export async function profileMetadata() {
  const profile = await readProfile();
  if (!profile) return {};
  const { subject, viewer, profiles } = profile;
  return { title: `${subject === viewer ? "Me" : profiles.get(subject)?.name ?? subject} · Monyo Markets` };
}

function Navigation({ mobile = false, own, openCount }: { mobile?: boolean; own: boolean; openCount: number }) {
  return <nav className={mobile ? "tabbar" : "mainnav"} aria-label="Main">
    {tabs.map(([name, label, path]) => {
      const current = own && name === "me";
      return <a key={name} href={path} className={`${mobile ? "tab" : "nav-a"}${current ? " is-on" : ""}`}
        aria-current={current ? "page" : undefined}>
        {mobile && <Icon name={name} />}<span>{label}</span>
        {name === "markets" && openCount > 0 && <b className={mobile ? "tab-badge" : "nav-badge"}>{openCount}</b>}
      </a>;
    })}
  </nav>;
}

function ProfileShell({ own, theme, entries, wallet, children }: {
  own: boolean; theme?: SiteTheme; entries?: LobbyMarket[]; wallet?: ReactNode; children: ReactNode;
}) {
  const openCount = entries?.filter(entry => entry.status !== "locked").length ?? 0;
  const snow = theme?.decoration === "snow" || theme?.decoration === "light-snow";
  return <div className={`p-profile ${styles.shell}`} data-theme={theme?.name}>
    {theme && <div className={`theme-fx theme-fx-${theme.name}`} aria-hidden="true">{snow && <span className="snow-layer" />}</div>}
    <header className="top">
      <div className="wrap bar-top">
        <a className="brand" href="/" aria-label="Monyo Markets home">
          <span className="brand-mark" aria-hidden="true"><b>M</b></span>
          <span className="brand-word"><span>MONYO</span><em>MARKETS</em></span>
        </a>
        <Navigation own={own} openCount={openCount} />
        {wallet ?? <span className="wallet"><Coin /><span className="wallet-u">Loading balance</span></span>}
      </div>
      <OddsTicker entries={entries} />
    </header>
    <main className="wrap main"><div className="pf-layout">{children}</div></main>
    <Navigation mobile own={own} openCount={openCount} />
  </div>;
}

async function ProfileIsland() {
  const profile = await readProfile();
  if (!profile) return null;
  const { state, viewer, subject, profiles, now } = profile;
  const own = viewer === subject;
  const { entries, byMarket, history, settled, board } = profileView(state, subject, own, now,
    (id, error) => console.error("Profile data unavailable", id, error));
  const card = playerCardValues(state, viewer, subject, profiles, board);
  const balance = getEntry(state.players, viewer)?.balance ?? startingBalance;
  return <ProfileShell own={own} theme={activeTheme(now, state.themeOverride)} entries={entries}
    wallet={<a className="wallet" href="/me"><Coin /><span className="wallet-n">{number.format(balance)}</span>
      <span className="wallet-u">credits</span>{avatar(viewer, profiles, true)}</a>}>
    <div className="pf-side"><PlayerCard card={card} subject={subject} profiles={profiles}
      history={history} settled={settled} equity={board && (card.row?.equity ?? startingBalance)} /></div>
    <div className="pf-main">
      {own && <OpenPositions rows={openPositionRows(entries, byMarket)} />}
      <History history={history} settled={settled} />
    </div>
  </ProfileShell>;
}

export function ProfilePage({ own = false }: { own?: boolean }) {
  return <Suspense fallback={<ProfileShell own={own}><p className="pf-muted">Loading profile…</p></ProfileShell>}>
    <ProfileIsland />
  </Suspense>;
}
