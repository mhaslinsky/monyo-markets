import { eastern, number, outcomes } from "@monyo-markets/contract";
import type { MarketView, Position, SiteProfile } from "@monyo-markets/contract";
import type { ReactNode } from "react";
import { resolvePlayer } from "@monyo-markets/contract";
import type { PlayerDisplay } from "@monyo-markets/contract";
import { Player } from "../../player.tsx";
import { Coin, Icon } from "../../lobby-cards.tsx";

import { TermInfo } from "../../term-info.tsx";

const cardShape = "min-w-0 rounded-[16px] border p-4 [box-shadow:var(--shadow)]";
export const card = `${cardShape} border-line bg-surface`;
export const cardTitle = "text-[12px]/[1.2] font-black tracking-[.13em] text-text-2 uppercase";
export const cardHead = "mb-3 flex items-center justify-between gap-3";
const label = "text-[11px] font-extrabold tracking-[.08em] text-text-2 uppercase";
const list = "mx-0 mb-0 list-none p-0";
const rule = "flex items-start gap-2.5 text-[14px] text-text-2 [&_.i]:mt-px [&_.i]:size-[18px] [&_.i]:text-text-3";
const tally = "flex items-center justify-between gap-1.5 rounded-[10px] px-2.5 py-[9px] text-[12px] font-extrabold";
const tallyValue = "shrink-0 font-mono text-[17px]/[normal] font-extrabold whitespace-nowrap";

function outcomeColor(color: string) {
  if (color === "yes") return "yes text-yes";
  if (color === "no") return "no text-no";
  return `${color} [color:var(--c,var(--text))]`;
}

export function MarketRules({ market, creator, profiles }: {
  market: MarketView; creator: PlayerDisplay; profiles: ReadonlyMap<string, SiteProfile>;
}) {
  return <section className={card}>
    <h2 className={`${cardTitle} mb-3`}>How it's decided</h2>
    <blockquote className="m-0 rounded-r-[10px] border-l-[3px] border-hype bg-surface-2 px-3.5 py-3 text-[15px]/[1.5] font-semibold whitespace-pre-wrap">
      {market.criteria}</blockquote>
    <ul className={`${list} mt-3.5 grid gap-2.5`}>
      <li className={rule}><Icon name="results" /><span><Player player={creator} nameOnly />, an admin, or a moderator {market.choices ? "chooses the winner." : "calls it YES or NO."} Admins and moderators can void.<TermInfo term="settled" /></span></li>
      <li className={rule}><Coin /><span>Each winning share pays 1 credit.</span></li>
    </ul>
    <div className="mt-4 border-t border-line pt-3.5">
      <h3 className="flex items-center gap-[7px] text-[12px] font-black tracking-[.12em] text-no uppercase"><Icon name="excluded" />Can't bet</h3>
      {market.excludedIds.length ? <ul className={`${list} mt-2.5 flex flex-wrap gap-2`}>{market.excludedIds.map(id =>
        <li key={id} className="flex items-center gap-2.5 rounded-[99px] bg-no-tint py-1.5 pr-3.5 pl-1.5 text-[14px] [box-shadow:inset_0_0_0_1px_var(--no-line)]">
          <Player player={resolvePlayer(id, profiles)} className="font-bold" /></li>)}</ul>
        : <p className="mt-1.5 text-text-2">No exclusions</p>}
    </div>
  </section>;
}

export function PositionCard({ market, holding, sell = false }: { market: MarketView; holding: Position | undefined; sell?: boolean }) {
  const held = outcomes(market).flatMap(({ label, color }) => {
    const shares = holding?.shares[label] ?? 0;
    return shares > 0 ? [{ label, color, shares }] : [];
  });
  const netCredits = holding?.netCredits ?? 0;
  const settled = market.status === "resolved" || market.status === "voided";
  const projected = (text: ReactNode, shares: number) => {
    const net = netCredits + shares;
    return <div className={`${tally} ${net < 0 ? "bg-no-tint text-no" : "bg-yes-tint text-yes"}`}><span>{text}</span>
      <b className={`${net < 0 ? "negative" : "positive"} ${tallyValue}`}>{net > 0 ? "+" : ""}{number.format(net)}</b></div>;
  };
  const single = held.length === 1 ? held[0] : undefined;
  const realized = settled || held.length === 0;
  const netLabel = netCredits > 0 ? "Net received" : "Net paid";
  const netRow = <div className={`mypos-net ${tally} mt-3.5 bg-surface-2`}><span>{realized ? "Net credits" : netLabel}</span>
    <b className={tallyValue}>{number.format(realized ? netCredits : Math.abs(netCredits))}</b></div>;
  const value = "mx-0 mt-0.5 mb-0 font-mono text-[21px]/[normal] font-extrabold";
  return <section className={`${cardShape} border-gold-line bg-position-card`}>
    <div className={cardHead}><h2 className={cardTitle}>Your position</h2>
      {single && <span className={`${outcomeColor(single.color)} rounded-[99px] bg-[color-mix(in_srgb,currentColor_12%,transparent)] px-2 py-0.5 text-[12px] font-black [box-shadow:inset_0_0_0_1px_color-mix(in_srgb,currentColor_45%,transparent)]`}>
        {single.label}</span>}
    </div>
    {held.length ? <>
      {held.map(({ label: side, color, shares }, index) => <div key={side} className={`flex flex-wrap items-end justify-between gap-3${index ? " mt-3" : ""}`}>
        <div className={outcomeColor(color)}><b className="block font-mono text-[42px]/[1] font-extrabold tracking-[-.04em]">{number.format(shares)}</b>
          <span className={label}>{side} shares{index === 0 && <TermInfo term="shares" />}</span></div>
        {!settled && <dl className="m-0 flex flex-wrap gap-x-[18px] gap-y-1.5">
          {single && <div><dt className={label}>{netLabel}</dt><dd className={value}>{number.format(Math.abs(netCredits))}</dd></div>}
          <div><dt className={label}>Pays if {side} wins{index === 0 && <TermInfo term="payout" />}</dt><dd className={`${value} text-gold`}>{number.format(shares)}</dd></div>
        </dl>}
      </div>)}
      {!settled && single ? <div className="mt-3.5 grid grid-cols-2 gap-2">
        {projected(<>If {single.label} wins</>, single.shares)}
        {projected(<>If {market.choices ? "another choice" : single.label === "YES" ? "NO" : "YES"} wins</>, 0)}
      </div> : netRow}
      {sell && <label className="btn btn-ghost mt-3 w-full cursor-pointer" htmlFor="trade-sell">Sell shares</label>}
    </> : <><p>No shares</p>{netCredits !== 0 && netRow}</>}
  </section>;
}

export function MarketStats({ market }: { market: MarketView }) {
  const counts = outcomes(market).map(({ label, color }) => ({ label, color, count: market.outstanding[label] }));
  const total = counts.reduce((sum, { count }) => sum + count, 0);
  const dates: [string, number][] = [
    ["Created", Date.parse(market.createdAt)],
    ["Closes", Date.parse(market.closeAt)],
  ];
  if (market.decideAt !== undefined) {
    dates.push(["Decided by", Date.parse(market.decideAt)]);
  }
  return <>
    <section className={card}>
      <div className={cardHead}><h2 className={cardTitle}>Shares in play</h2><b>{number.format(total)}</b></div>
      <div className="grid gap-2.5">{counts.map(({ label, color, count }) => {
        const percent = total ? Math.round(100 * count / total) : 0;
        return <div key={label} className="grid grid-cols-[minmax(48px,1fr)_minmax(0,2fr)_auto_38px] items-center gap-2 text-[13px]"><span>{label}</span>
          <svg className="h-2.5 w-full overflow-hidden rounded-[99px] bg-surface-3" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
            <rect className={`odds-fill ${color}`} width={percent} height="10" />
          </svg>
          <b className="text-right font-mono">{number.format(count)}</b><span className="text-right font-mono">{percent}%</span>
        </div>;
      })}</div>
    </section>
    <section className={card}>
      <h2 className={`${cardTitle} mb-3`}>Details</h2>
      <dl className="m-0 grid">
        {dates.filter(([, date]) => Number.isFinite(date)).map(([name, date]) =>
          <div key={name} className="flex items-baseline justify-between gap-3 border-t border-line py-2.5 text-[13.5px]">
            <dt className={label}>{name}</dt><dd className="m-0 text-right font-bold">{eastern.format(date)} ET</dd></div>)}
        <div className="flex items-baseline justify-between gap-3 border-t border-line py-2.5 text-[13.5px]">
          <dt className={label}>Liquidity</dt><dd className="m-0 text-right font-bold">{number.format(market.liquidity)}</dd></div>
      </dl>
    </section>
  </>;
}
