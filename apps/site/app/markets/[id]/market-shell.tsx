import { oddsPercent, outcomes, ranked } from "@monyo-markets/contract";
import type { LobbyMarket, SiteTheme } from "@monyo-markets/contract";
import { Fragment } from "react";
import type { ReactNode } from "react";
import { Coin, Icon } from "../../lobby-cards.tsx";
import styles from "../../market-shell.module.css";

const tabs = [
  ["markets", "Markets", "/"], ["results", "Results", "/results"],
  ["leaderboard", "Leaderboard", "/leaderboard"], ["me", "Me", "/me"],
] as const;

export function Flame() {
  return <svg className="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12.6 2.2c.5 3 2.4 4.4 3.9 6.2 1.4 1.7 2.3 3.9 2.3 6.5a6.8 6.8 0 0 1-13.6 0c0-2.9 1.5-4.9 3-6.2.1 1.8.8 3 2.1 3.7-.4-3.6.5-6.7 2.3-9.2z" />
  </svg>;
}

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

function Ticker({ entries }: { entries?: LobbyMarket[] }) {
  const items = entries?.map(({ market, status }) => {
    const odds = market.choices ? ranked(market).slice(0, 3) : outcomes(market);
    const prices = odds.map(({ label, price, color }) => ({ text: `${label} ${oddsPercent(price)}%`, color }));
    const textLength = prices.reduce((length, price) => length + price.text.length, market.question.length);
    const markup = <span className="tk" key={market.id}>
      {status === "locked" ? <span className="tk-lock"><Icon name="lock" /></span>
        : status === "soon" ? <span className="tk-soon"><Flame /></span> : <i className="tk-dot" />}
      <span className="tk-q">{market.question}</span>
      {prices.map(({ color, text }) => <b key={color} className={`tk-price ${color}`}>{text}</b>)}
    </span>;
    return { markup, width: 58 + 6 * textLength };
  }) ?? [];
  const width = items.reduce((total, item) => total + item.width, 0);
  const repeatCount = width ? Math.ceil(2800 / width) - 1 : 0;
  const row = items.map(({ markup }) => markup);
  const half = <>{row}{repeatCount > 0 && <span aria-hidden="true" className="ticker-repeat">
    {Array.from({ length: repeatCount }, (_, index) => <Fragment key={index}>{row}</Fragment>)}
  </span>}</>;
  return <div className="ticker" aria-label="Current odds">
    <span className="ticker-label"><span className="dot" />Odds</span>
    <div className="ticker-viewport" tabIndex={0}>
      {items.length ? <div className="ticker-track">
        <span className="ticker-items">{half}</span><span aria-hidden="true" className="ticker-dup">{half}</span>
      </div> : entries && <span className="tk">No markets</span>}
    </div>
  </div>;
}

export function MarketShell({ theme, entries, balance, children }: {
  theme?: SiteTheme; entries?: LobbyMarket[]; balance?: ReactNode; children: ReactNode;
}) {
  const openCount = entries?.filter(({ status }) => status !== "locked").length ?? 0;
  const snow = theme?.decoration === "snow" || theme?.decoration === "light-snow";
  return <div id="market-shell" className={`p-markets p-market ${styles.shell}`} data-theme={theme?.name}>
    {theme && <div className={`theme-fx theme-fx-${theme.name}`} aria-hidden="true">{snow && <span className="snow-layer" />}</div>}
    <header className="top">
      <div className="wrap bar-top">
        <a className="brand" href="/" aria-label="Monyo Markets home">
          <span className="brand-mark" aria-hidden="true"><b>M</b></span>
          <span className="brand-word"><span>MONYO</span><em>MARKETS</em></span>
        </a>
        <Navigation openCount={openCount} />
        {balance ?? <span className="wallet"><Coin /><span className="wallet-u">Loading balance</span></span>}
      </div>
      <Ticker entries={entries} />
    </header>
    <main className="wrap main mk-layout">{children}</main>
    <Navigation mobile openCount={openCount} />
  </div>;
}
