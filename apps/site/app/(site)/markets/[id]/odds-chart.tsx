import { marketHistory, oddsPercent, plotWidth, plotY } from "@monyo-markets/contract";
import type { MarketView, TradeRecord } from "@monyo-markets/contract";
import { card, cardHead, cardTitle } from "./market-cards.tsx";

// Each label sits on its guide line, 52, 92 or 132 of the 184 viewBox units down the plot.
const guides = [
  [75, "top-[calc(170px*52/184)] wide:top-[calc(200px*52/184)]"],
  [50, "top-[calc(170px*92/184)] wide:top-[calc(200px*92/184)]"],
  [25, "top-[calc(170px*132/184)] wide:top-[calc(200px*132/184)]"],
] as const;
const stroke = "fill-none stroke-(--c) stroke-2 [vector-effect:non-scaling-stroke]";

function traceColor(color: string) {
  return color === "yes" ? "yes [--c:var(--yes)]" : color;
}

export function OddsChart({ market, trades }: { market: MarketView; trades: readonly TradeRecord[] }) {
  const { series, records, indexX } = marketHistory(market, trades);
  if (!records.length && market.status !== "open") {
    return <section className={card}><h2 className={`${cardTitle} mb-3`}>Odds history</h2><p>No recorded trades</p></section>;
  }
  const leading = series.reduce((best, outcome) => outcome.price > best.price ? outcome : best);
  const current = oddsPercent(leading.price);
  const currentY = plotY(leading.price);
  const labelTop = Math.max(3, currentY - 28);
  return <section className={card}>
    <div className={cardHead}><h2 className={cardTitle}>Odds history</h2>
      {records.length ? <span className="text-[12px]">{records.length} {records.length === 1 ? "trade" : "trades"}</span>
        : <span className="pill pill-locked">Starts soon</span>}
    </div>
    <div className="relative overflow-hidden rounded-[12px] bg-[linear-gradient(180deg,var(--surface-2),transparent)]">
      <svg className="block h-[170px] w-full wide:h-[200px]" viewBox={`0 0 ${plotWidth} 184`} preserveAspectRatio="none" role="img"
        aria-label={records.length ? `Odds after ${records.length} trades, in trade order` : `Current ${leading.label} odds: ${current}%`}>
        {guides.map(([percent]) => <line key={percent} className="fill-none stroke-line-2 [stroke-dasharray:3_3] [vector-effect:non-scaling-stroke]" x1="0" x2={plotWidth}
          y1={plotY(percent * 100)} y2={plotY(percent * 100)} />)}
        {records.length ? <>
          {series.map(({ label, color }) => <polyline key={label} className={`${stroke} ${traceColor(color)}`}
            points={records.map(({ prices }, index) => `${indexX(index)},${plotY(prices[label])}`).join(" ")} />)}
          {records.map(({ prices, side }, index) => {
            const outcome = series.find(({ label }) => label === side) ?? leading;
            const price = prices[outcome.label];
            return <circle key={index} className={`trade-point fill-(--c) ${traceColor(outcome.color)}`} cx={indexX(index)} cy={plotY(price)} r="3">
              <title>{`${outcome.label} ${oddsPercent(price)}%`}</title></circle>;
          })}
        </> : <>
          <line className={`${stroke} opacity-65 [stroke-dasharray:2_4] ${traceColor(leading.color)}`} x1="0" x2={plotWidth - 22} y1={currentY} y2={currentY} />
          <circle className={`fill-(--c) ${traceColor(leading.color)}`} cx={plotWidth - 22} cy={currentY} r="6" />
        </>}
      </svg>
      <div aria-hidden="true">{guides.map(([percent, top]) =>
        <span key={percent} className={`absolute left-[7px] font-mono text-[11px]/[normal] font-normal text-text-2 [transform:translateY(-100%)] ${top}`}>{percent}</span>)}</div>
      {records.length ? <ul className="m-0 flex list-none flex-wrap gap-x-3.5 gap-y-1.5 px-2 pt-1 pb-2">{series.map(({ color, label }) =>
        <li key={label} className={`flex min-w-0 items-center gap-[5px] text-[12px] ${traceColor(color)}`}>
          <span className="size-2 shrink-0 rounded-[50%] bg-(--c)" /><span className="choice-name" title={label}>{label}</span>
        </li>)}</ul> : <>
        <svg className="pointer-events-none absolute top-0 right-2" viewBox="0 0 112 184" width="112" height="100%"
          preserveAspectRatio="none" aria-hidden="true">
          <rect className="fill-surface stroke-line" x="3" y={labelTop} width="106" height="21" rx="6" />
          <text className="fill-text font-mono text-[12px]/[normal] font-extrabold" x="56" y={labelTop + 14} textAnchor="middle">{`Now ${current}%`}</text>
        </svg>
        <p className="absolute bottom-1.5 left-3 rounded-[8px] bg-surface px-2.5 py-1.5 text-[13px] font-bold text-text-2 [box-shadow:inset_0_0_0_1px_var(--line)]">Chart starts with the next bet</p>
      </>}
    </div>
  </section>;
}
