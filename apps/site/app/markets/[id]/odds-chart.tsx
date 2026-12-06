import { marketHistory, oddsPercent, plotWidth, plotY } from "@monyo-markets/contract";
import type { MarketView, TradeRecord } from "@monyo-markets/contract";

const guides = [75, 50, 25];

export function OddsChart({ market, trades }: { market: MarketView; trades: readonly TradeRecord[] }) {
  const { series, records, indexX } = marketHistory(market, trades);
  if (!records.length && market.status !== "open") {
    return <section className="mk-card mk-chart"><h2>Odds history</h2><p>No recorded trades</p></section>;
  }
  const leading = series.reduce((best, outcome) => outcome.price > best.price ? outcome : best);
  const current = oddsPercent(leading.price);
  const currentY = plotY(leading.price);
  const labelTop = Math.max(3, currentY - 28);
  return <section className="mk-card mk-chart">
    <div className="mk-card-head"><h2>Odds history</h2>
      {records.length ? <span>{records.length} {records.length === 1 ? "trade" : "trades"}</span>
        : <span className="pill pill-locked">Starts soon</span>}
    </div>
    <div className="chart-box">
      <svg className="odds-graph" viewBox={`0 0 ${plotWidth} 184`} preserveAspectRatio="none" role="img"
        aria-label={records.length ? `Odds after ${records.length} trades, in trade order` : `Current ${leading.label} odds: ${current}%`}>
        {guides.map(percent => <line key={percent} className="chart-guide" x1="0" x2={plotWidth}
          y1={plotY(percent * 100)} y2={plotY(percent * 100)} />)}
        {records.length ? <>
          {series.map(({ label, color }) => <polyline key={label} className={`chart-trace ${color}`}
            points={records.map(({ prices }, index) => `${indexX(index)},${plotY(prices[label])}`).join(" ")} />)}
          {records.map(({ prices, side }, index) => {
            const outcome = series.find(({ label }) => label === side) ?? leading;
            const price = prices[outcome.label];
            return <circle key={index} className={`trade-point ${outcome.color}`} cx={indexX(index)} cy={plotY(price)} r="3">
              <title>{`${outcome.label} ${oddsPercent(price)}%`}</title></circle>;
          })}
        </> : <>
          <line className={`chart-now ${leading.color}`} x1="0" x2={plotWidth - 22} y1={currentY} y2={currentY} />
          <circle className={`chart-current ${leading.color}`} cx={plotWidth - 22} cy={currentY} r="6" />
        </>}
      </svg>
      <div aria-hidden="true">{guides.map(percent =>
        <span key={percent} className={`guide-label guide-${percent}`}>{percent}</span>)}</div>
      {records.length ? <ul className="chart-key">{series.map(({ color, label }) =>
        <li key={label} className={color}><span />{label}</li>)}</ul> : <>
        <svg className="chart-now-label" viewBox="0 0 112 184" width="112" height="100%"
          preserveAspectRatio="none" aria-hidden="true">
          <rect x="3" y={labelTop} width="106" height="21" rx="6" />
          <text x="56" y={labelTop + 14} textAnchor="middle">{`Now ${current}%`}</text>
        </svg>
        <p className="chart-empty">Chart starts with the next bet</p>
      </>}
    </div>
  </section>;
}
