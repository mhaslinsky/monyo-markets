import { isMarketId, number, oddsPercent } from "@monyo-markets/contract";
import type { SiteProfile } from "@monyo-markets/contract";
import { closingOdds, settlementDate, signed } from "@monyo-markets/contract/results";
import type { Result, ViewerResult } from "@monyo-markets/contract/results";
import Link from "next/link.js";
import { avatar, Coin, Icon } from "../lobby-cards.tsx";

const check = <svg className="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M5 12.5 9.5 17 19 7.5" /></svg>;
const refund = <svg className="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4 3.5V8h4.5" /></svg>;
const bolt = <svg className="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.5 2 4 14h6.5L9.5 22 20 9.5h-6.5z" /></svg>;
const crown = <svg className="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 7.5 7.6 11 12 4.5l4.4 6.5L21 7.5l-1.8 11H4.8z" /><rect x="4.8" y="19.5" width="14.4" height="2" rx="1" /></svg>;

function ViewerOutcome({ kind, net }: ViewerResult) {
  if (kind === "void") return <div className="you-res you-void"><span>{refund}Your trades were reversed</span></div>;
  if (kind === "none") return <div className="you-res you-void">You didn’t trade</div>;
  if (kind === "even") return <div className="you-res you-void">You broke even</div>;
  return <div className={`you-res you-${kind}`}>
    <span>{kind === "win" ? <><Icon name="results" />You won</> : "You lost"}</span>
    <b>{kind === "win" ? signed.format(net) : number.format(-net)}</b>
  </div>;
}

function ClosingOdds({ market, odds, winner }: Result) {
  if (!winner) return <div className="void-box"><span className="void-stamp">VOID</span><p>All trades reversed</p></div>;
  const ranked = closingOdds(odds, winner);
  if (market.choices) return <div className="res-choices">
    {ranked.map((item) => <div key={item.label} className={`rc-row ${item.color}${item === winner ? " rc-win" : ""}`}>
      {item === winner ? <span className="rc-crown">{crown}</span> : <span className="ch-dot" />}
      <span className="rc-label">{item.label}</span>{item === winner && <span className="rc-tag">Winner</span>}
      <span className="rc-px">{`${oddsPercent(item.price)}%`}</span>
    </div>)}
    <span className="rc-note">Odds at close</span>
  </div>;
  return <div className="res-odds">
    {ranked.map((item) => <div key={item.label} className={`res-tile ${item === winner ? "res-win" : "res-lose"} ${item.color}`}>
      {item === winner && <span className="res-ribbon">{crown}Winner</span>}
      <span className="res-side">{item.label}</span><span className="res-px">{oddsPercent(item.price)}<small>%</small></span>
      <span className="res-mult">at close</span>
    </div>)}
  </div>;
}

export function resultCard(result: Result, profiles: ReadonlyMap<string, SiteProfile>, featured: boolean) {
  const { market, kind, winner, paid, viewer, settledAt, badge } = result;
  const creator = profiles.get(market.creatorId)?.name ?? market.creatorId;
  return <article key={market.id} className={`res ${winner ? "is-won" : "is-void"}${featured ? " res-featured" : ""}`} data-w={kind}>
    {featured && winner && <span className="confetti" aria-hidden="true" />}
    <div className="res-top">
      {winner ? <span className="pill pill-final">{check}Final</span> : <span className="pill pill-void">{refund}Void</span>}
      {badge === "favorite" && <span className="pill pill-fav">Favorite won</span>}
      {badge === "upset" && <span className="pill pill-upset">{bolt}Upset</span>}
      {Number.isFinite(settledAt) && <span className="res-when">{`Settled ${settlementDate.format(settledAt)}`}</span>}
    </div>
    <h2 className="res-q">{isMarketId(market.id) ? <Link href={`/markets/${market.id}`}>{market.question}</Link> : market.question}</h2>
    <div className="res-by">{avatar(market.creatorId, profiles)}<span>{`by ${creator}`}</span>
      {market.choices && <span className="chip-kind">Multiple choice</span>}
    </div>
    {winner && <div className="stamp"><Icon name="results" />{`${winner.label} wins`}</div>}
    <ClosingOdds {...result} />
    {winner && <p className="res-paid"><Coin /><span>Paid out <b>{number.format(paid)}</b>{` credits to ${winner.label} holders`}</span></p>}
    <ViewerOutcome {...viewer} />
  </article>;
}
