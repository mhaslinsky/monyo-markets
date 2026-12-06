import { eastern, number, outcomes } from "@monyo-markets/contract";
import type { MarketView, Position, SiteProfile } from "@monyo-markets/contract";
import { avatar, Coin, Icon } from "../../lobby-cards.tsx";

export function MarketRules({ market, name, profiles }: {
  market: MarketView; name: string; profiles: ReadonlyMap<string, SiteProfile>;
}) {
  return <section className="mk-card mk-rules">
    <h2>How it's decided</h2>
    <blockquote className="rule-q">{market.criteria}</blockquote>
    <ul className="rule-list">
      <li><Icon name="results" /><span>{name} or an admin resolves the market.</span></li>
      <li><Coin /><span>Each winning share pays 1 credit.</span></li>
    </ul>
    <div className="cant"><h3><Icon name="excluded" />Can't bet</h3>
      {market.excludedIds.length ? <ul className="cant-list">{market.excludedIds.map(id =>
        <li key={id}>{avatar(id, profiles)}<b>{profiles.get(id)?.name ?? id}</b></li>)}</ul>
        : <p>No exclusions</p>}
    </div>
  </section>;
}

export function PositionCard({ market, holding }: { market: MarketView; holding: Position | undefined }) {
  const held = outcomes(market).flatMap(({ label, color }) => {
    const shares = holding?.shares[label] ?? 0;
    return shares > 0 ? [{ label, color, shares }] : [];
  });
  const netCredits = holding?.netCredits ?? 0;
  const settled = market.status === "resolved" || market.status === "voided";
  const projected = (shares: number) => {
    const net = netCredits + shares;
    return <b className={net < 0 ? "negative" : "positive"}>{net > 0 ? "+" : ""}{number.format(net)}</b>;
  };
  const single = held.length === 1 ? held[0] : undefined;
  const realized = settled || held.length === 0;
  const netLabel = netCredits > 0 ? "Net received" : "Net paid";
  const netRow = <div className="mypos-net"><span>{realized ? "Net credits" : netLabel}</span>
    <b>{number.format(realized ? netCredits : Math.abs(netCredits))}</b></div>;
  return <section className="mk-card mypos">
    <div className="mk-card-head"><h2>Your position</h2>
      {single && <span className={`position-side ${single.color}`}>{single.label}</span>}
    </div>
    {held.length ? <>
      {held.map(({ label, color, shares }) => <div key={label} className="mypos-main">
        <div className={`mypos-shares ${color}`}><b>{number.format(shares)}</b><span>{label} shares</span></div>
        {!settled && <dl>
          {single && <div><dt>{netLabel}</dt><dd>{number.format(Math.abs(netCredits))}</dd></div>}
          <div><dt>Pays if {label} wins</dt><dd className="mypos-pay">{number.format(shares)}</dd></div>
        </dl>}
      </div>)}
      {!settled && single ? <div className="mypos-outcomes">
        <div><span>If {single.label} wins</span>{projected(single.shares)}</div>
        <div><span>If {market.choices ? "another choice" : single.label === "YES" ? "NO" : "YES"} wins</span>{projected(0)}</div>
      </div> : netRow}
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
    <section className="mk-card">
      <div className="mk-card-head"><h2>Shares in play</h2><b>{number.format(total)}</b></div>
      <div className="split2">{counts.map(({ label, color, count }) => {
        const percent = total ? Math.round(100 * count / total) : 0;
        return <div key={label} className="split2-row"><span>{label}</span>
          <svg className="split2-bar" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
            <rect className={`odds-fill ${color}`} width={percent} height="10" />
          </svg>
          <b>{number.format(count)}</b><span>{percent}%</span>
        </div>;
      })}</div>
    </section>
    <section className="mk-card">
      <h2>Details</h2>
      <dl className="mk-details">
        {dates.filter(([, date]) => Number.isFinite(date)).map(([label, date]) =>
          <div key={label}><dt>{label}</dt><dd>{eastern.format(date)} ET</dd></div>)}
        <div><dt>Liquidity</dt><dd>{number.format(market.liquidity)}</dd></div>
      </dl>
    </section>
  </>;
}
