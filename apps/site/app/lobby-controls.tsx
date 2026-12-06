import type { LobbyMarket } from "@monyo-markets/contract";
import { filters, tickerContents } from "@monyo-markets/contract/lobby-display";
import { Fragment } from "react";
import { Flame, Icon } from "./lobby-cards.tsx";

export function MarketFilters({ counts }: { counts: Record<(typeof filters)[number][0], number> }) {
  return <div className="chips" role="radiogroup" aria-label="Filter markets">
    {filters.map(([name, label]) => <label key={name} className={name === "soon" ? "chip chip-soon" : "chip"}>
      <input type="radio" name="market-filter" id={`filter-${name}`} defaultChecked={name === "all"} />
      {`${label} `}<b>{counts[name]}</b>
    </label>)}
  </div>;
}

export function OddsTicker({ entries }: { entries?: readonly LobbyMarket[] }) {
  const { items, repeatCount } = tickerContents(entries ?? []);
  const markets = items.map(({ id, question, status, prices }) => <span key={id} className="tk">
    {status === "locked" ? <span className="tk-lock"><Icon name="lock" /></span> :
      status === "soon" ? <span className="tk-soon"><Flame /></span> : <i className="tk-dot" />}
    <span className="tk-q">{question}</span>
    {prices.map(({ text, color }) => <b key={color} className={`tk-price ${color}`}>{text}</b>)}
  </span>);
  const half = <>
    {markets}
    {repeatCount > 0 && <span aria-hidden="true" className="ticker-repeat">
      {Array.from({ length: repeatCount }, (_, index) => <Fragment key={index}>{markets}</Fragment>)}
    </span>}
  </>;
  return <div className="ticker" aria-label="Current odds">
    <span className="ticker-label"><span className="dot" />Odds</span>
    <div className="ticker-viewport" tabIndex={0}>
      {entries && (items.length ? <div className="ticker-track">
        <span className="ticker-items">{half}</span>
        <span aria-hidden="true" className="ticker-dup">{half}</span>
      </div> : <span className="tk">No markets</span>)}
    </div>
  </div>;
}
