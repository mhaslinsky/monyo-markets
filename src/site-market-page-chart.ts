import { html } from "./site-html.ts";
import { append, oddsPercent, outcomes } from "./site-lobby.ts";
import type { MarketView, TradeRecord } from "@monyo-markets/contract";

const plotWidth = 600;
const plotHeight = 160;
const plotY = (price: number) => 12 + (1 - price / 10_000) * plotHeight;
const guides = append([75, 50, 25].map((percent) => html`
  <line class="chart-guide" x1="0" x2="${plotWidth}" y1="${plotY(percent * 100)}" y2="${plotY(percent * 100)}"/>
`));
const guideLabels = append([75, 50, 25].map((percent) =>
  html`<span class="guide-label guide-${percent}">${percent}</span>`));

function validPrice(price: number) {
  return Number.isInteger(price) && price >= 0 && price <= 10_000;
}

export function oddsChart(market: MarketView, trades: readonly TradeRecord[]) {
  const options = outcomes(market);
  const series = market.choices ? options : options.filter(({ label }) => label === "YES");
  const records = trades.filter((trade) => trade.marketId === market.id &&
    options.some(({ label }) => label === trade.side) && series.every(({ label }) => validPrice(trade.prices?.[label])));
  if (!records.length && market.status !== "open") {
    return html`<section class="mk-card mk-chart">
      <h2>Odds history</h2>
      <p>No recorded trades</p>
    </section>`;
  }
  const leading = series.reduce((best, outcome) => outcome.price > best.price ? outcome : best);
  const indexX = (index: number) => records.length === 1 ? plotWidth / 2
    : 28 + index * (plotWidth - 50) / (records.length - 1);
  const current = oddsPercent(leading.price);
  const currentY = plotY(leading.price);
  const labelTop = Math.max(3, currentY - 28);
  const graph = records.length ? html`
    ${append(series.map(({ label, color }) => html`
      <polyline class="chart-trace ${color}" points="${records.map(({ prices }, index) =>
        `${indexX(index)},${plotY(prices[label])}`).join(" ")}"/>
    `))}
    ${append(records.map(({ prices, side }, index) => {
      const outcome = series.find(({ label }) => label === side) ?? leading;
      const price = prices[outcome.label];
      return html`<circle class="trade-point ${outcome.color}" cx="${indexX(index)}" cy="${plotY(price)}" r="3">
        <title>${outcome.label} ${oddsPercent(price)}%</title></circle>`;
    }))}`
    : html`<line class="chart-now ${leading.color}" x1="0" x2="${plotWidth - 22}"
        y1="${currentY}" y2="${currentY}"/>
      <circle class="chart-current ${leading.color}" cx="${plotWidth - 22}" cy="${currentY}" r="6"/>`;
  return html`<section class="mk-card mk-chart">
    <div class="mk-card-head"><h2>Odds history</h2>
      ${records.length ? html`<span>${records.length} ${records.length === 1 ? "trade" : "trades"}</span>`
        : html`<span class="pill pill-locked">Starts soon</span>`}
    </div>
    <div class="chart-box">
      <svg class="odds-graph" viewBox="0 0 ${plotWidth} 184" preserveAspectRatio="none" role="img"
        aria-label="${records.length ? `Odds after ${records.length} trades, in trade order` : `Current ${leading.label} odds: ${current}%`}">
        ${guides}${graph}
      </svg>
      <div aria-hidden="true">${guideLabels}</div>
      ${records.length ? html`<ul class="chart-key">${append(series.map(({ color, label }) =>
        html`<li class="${color}"><span></span>${label}</li>`))}</ul>`
        : html`<svg class="chart-now-label" viewBox="0 0 112 184" width="112" height="100%" preserveAspectRatio="none" aria-hidden="true">
          <rect x="3" y="${labelTop}" width="106" height="21" rx="6"/>
          <text x="56" y="${labelTop + 14}" text-anchor="middle">Now ${current}%</text>
        </svg><p class="chart-empty">Chart starts with the next bet</p>`}
    </div>
  </section>`;
}
