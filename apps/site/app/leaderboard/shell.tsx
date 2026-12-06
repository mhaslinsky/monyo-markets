import type { LobbyMarket, SiteTheme } from "@monyo-markets/contract";
import type { ReactNode } from "react";
import { Coin, Icon } from "../lobby-cards.tsx";
import { OddsTicker } from "../lobby-controls.tsx";
import styles from "../market-shell.module.css";

const tabs = [
  ["markets", "Markets", "/"], ["results", "Results", "/results"],
  ["leaderboard", "Leaderboard", "/leaderboard"], ["me", "Me", "/me"],
] as const;

function Navigation({ mobile = false, openCount }: { mobile?: boolean; openCount: number }) {
  return <nav className={mobile ? "tabbar" : "mainnav"} aria-label="Main">
    {tabs.map(([name, label, path]) => <a key={name} href={path}
      className={`${mobile ? "tab" : "nav-a"}${name === "leaderboard" ? " is-on" : ""}`}
      aria-current={name === "leaderboard" ? "page" : undefined}>
      {mobile && <Icon name={name} />}<span>{label}</span>
      {name === "markets" && openCount > 0 && <b className={mobile ? "tab-badge" : "nav-badge"}>{openCount}</b>}
    </a>)}
  </nav>;
}

export const loadingBalance = <span className="wallet"><Coin /> <span className="wallet-u">Loading balance</span></span>;

export function LeaderboardShell({ theme, entries, balance = loadingBalance, children }: {
  theme?: SiteTheme; entries?: LobbyMarket[]; balance?: ReactNode; children: ReactNode;
}) {
  const snow = theme?.decoration === "snow" || theme?.decoration === "light-snow";
  const openCount = entries?.filter(({ status }) => status !== "locked").length ?? 0;
  return <div className={`p-markets p-leaderboard ${styles.shell}`} id="leaderboard-shell" data-theme={theme?.name}>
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
      <OddsTicker entries={entries} />
    </header>
    <main className="wrap main">{children}</main>
    <Navigation mobile openCount={openCount} />
  </div>;
}
