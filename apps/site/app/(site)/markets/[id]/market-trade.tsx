import { DEFAULT_BUY_FEE_BASIS_POINTS, number, oddsPercent, outcomes, redemptionLines, tradeFeeRows, tradeReceiptLines, tradeTotal } from "@monyo-markets/contract";
import type { MarketView, Quote } from "@monyo-markets/contract";
import { tradePath } from "@monyo-markets/site-server";
import type { TradePanelState } from "@monyo-markets/site-server";
import { Bonyo } from "../../../bonyo.tsx";
import { TermInfo } from "../../term-info.tsx";
import { pickBonyoBuyQuip } from "./bonyo-buy-quips.ts";
import { cardTitle } from "./market-cards.tsx";
import { QuoteTimer } from "./quote-timer.tsx";
import { TradeScroll } from "./trade-scroll.tsx";

const field = "grid min-w-0 gap-1.5 text-[12px] font-bold text-text-2";
const control = ["box-border h-12 w-full min-w-0 rounded-[12px] border border-line-2 bg-surface px-3 font-mono text-[18px]",
  "font-extrabold text-text focus-visible:outline-3 focus-visible:outline-hype"].join(" ");
const segment = ["relative grid min-h-11 place-items-center rounded-[10px] text-[15px] font-extrabold text-text-2",
  "has-[:checked]:bg-surface has-[:checked]:text-text has-[:checked]:[box-shadow:var(--shadow)]",
  "has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-hype"].join(" ");
const radio = "absolute inset-0 m-0 cursor-pointer appearance-none rounded-[inherit]";
const big = "block font-mono text-[40px]/[1] font-extrabold tracking-[-.04em]";
const labelRow = "flex min-h-9 items-center";
const small = "mt-1 block text-[12px] font-bold text-text-2";
const note = "rounded-[10px] px-3 py-2.5 text-[14px] font-bold";

function TicketPair({ quote }: { quote: Quote }) {
  const buy = quote.trade === "buy";
  return <>
    <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
      <div><b className={`${big} text-gold`}>{number.format(quote.credits)}</b>
        <span className={small}>{quote.fee ? "Share cost" : buy ? "Credits to spend" : "Credits you get"}</span></div>
      <span className="text-[20px] text-text-3" aria-hidden="true">{buy ? "→" : "←"}</span>
      <div className="text-right"><b className={big}>{number.format(quote.shares)}</b>
        <span className={small}>{quote.side} shares{buy ? "" : " to sell"}</span></div>
    </div>
    {tradeFeeRows(quote).slice(1).map(([label, value]) => <span key={label} className={small}>{label}: {value}</span>)}
    {redemptionLines(quote).map((line) => <span key={line} className={small}>{line}</span>)}
    {!buy && <span className={small}>The spread<TermInfo term="spread" /></span>}
  </>;
}

/** The last trade result: still shown after the market closes, without the trade controls. */
export function TradeReceipt({ state, className = "mx-4 mt-3" }: { state?: TradePanelState; className?: string }) {
  const text = state?.kind === "notice" ? state.text : state?.kind === "quote" ? state.notice : undefined;
  if (text) return <p className={`${note} ${className} bg-no-tint text-no`} role="alert">{text}</p>;
  if (state?.kind !== "filled") return null;
  return <div className={`${note} ${className} bg-yes-tint text-yes`} role="status">
    <b className="block text-[16px]">Filled</b>
    {state.quote.trade === "buy" ? "Bought" : "Sold"} {number.format(state.quote.shares)} {state.quote.side} shares
    for {number.format(tradeTotal(state.quote))} credits. Balance: {number.format(state.balance)}.
    {tradeReceiptLines(state.quote).map((line) => <span key={line} className="block">{line}</span>)}
    {state.catchingUp && <span className="block text-text-2">Catching up</span>}
    {state.quote.trade === "buy" && <span className="mt-2.5 flex items-center gap-2.5 border-t border-yes/20 pt-2.5 text-text">
      <Bonyo shades face />
      <span>
        <span className="block text-[10px] font-black tracking-[.16em] text-hype uppercase">Bonyo</span>
        <span className="font-extrabold italic">{`${number.format(state.quote.shares)} ${state.quote.side}. ${pickBonyoBuyQuip(state.quote.id)}`}</span>
      </span>
    </span>}
  </div>;
}

export function TradePanel({ market, balance, csrf, quoteToken, confirmToken, state, remaining }: {
  market: MarketView; balance: number; csrf: string; quoteToken: string; confirmToken?: string;
  state?: TradePanelState; remaining: number;
}) {
  const action = tradePath(market.id);
  const pending = state?.kind === "quote" ? state.quote : undefined;
  const sell = pending?.trade === "sell";
  const form = <form className="group px-4 pt-3 pb-4" method="post" action={action}>
    <input type="hidden" name="csrf" value={csrf} /><input type="hidden" name="request" value={quoteToken} />
    <fieldset className="m-0 grid grid-cols-2 gap-1 rounded-[13px] border border-line bg-surface-2 p-1">
      <legend className="sr-only">Trade</legend>
      <label className={segment}><input className={radio} type="radio" name="trade" value="buy" id="trade-buy" defaultChecked={!sell} />Buy</label>
      <label className={segment}><input className={radio} type="radio" name="trade" value="sell" id="trade-sell" defaultChecked={sell} />Sell</label>
    </fieldset>
    <div className="mt-3 grid grid-cols-[minmax(80px,.75fr)_minmax(0,1.5fr)] items-end gap-2.5">
      <label className={field}><span className={labelRow}>Side</span>
        <select className={control} name="side" defaultValue={pending?.side}>
          {outcomes(market).map(({ label }) => <option key={label} value={label}>{label}</option>)}
        </select></label>
      <div className={field}>
        <div className={labelRow}>
          <label htmlFor="trade-amount">
            <span className="group-has-[#trade-sell:checked]:hidden">
              {DEFAULT_BUY_FEE_BASIS_POINTS > 0 || pending?.fee ? "Credits for shares" : "Credits to spend"}
            </span>
            <span className="hidden group-has-[#trade-sell:checked]:inline">Shares to sell</span>
          </label>
          <TermInfo term="credits" className="group-has-[#trade-sell:checked]:hidden" />
        </div>
        <input className={control} type="number" id="trade-amount" name="amount" min="1" step="1" max={Number.MAX_SAFE_INTEGER} inputMode="numeric" required
          defaultValue={pending?.amount} />
      </div>
    </div>
    <button className="btn btn-ghost mt-3 w-full cursor-pointer border-0">Get quote</button>
  </form>;
  return <section id="trade" className="min-w-0 scroll-mt-[124px] overflow-hidden rounded-[17px] border border-[color-mix(in_srgb,var(--hype)_42%,var(--line))] bg-surface [box-shadow:var(--shadow)]">
    <TradeScroll />
    <div className="flex flex-wrap items-baseline justify-between gap-x-2 px-4 pt-4">
      <h2 className="text-[20px] font-black tracking-[-.01em] uppercase italic">Trade shares</h2>
      <span className="font-mono text-[11px] font-semibold text-text-2">{number.format(balance)} credits</span>
      <p className="w-full font-mono text-[12px] font-bold text-text-2">Now {outcomes(market).map(({ label, price }) =>
        `${label} ${oddsPercent(price)}%`).join(" · ")}<TermInfo term="price" /></p>
    </div>
    <TradeReceipt state={state} />
    {pending && confirmToken ? <>
      <div className="mt-3 bg-[linear-gradient(120deg,color-mix(in_srgb,var(--hype)_9%,var(--surface)),var(--surface)_88%)] px-4 pt-3.5 pb-4 [border-top:1px_dashed_var(--line-2)]">
        <div className="flex items-center justify-between gap-2">
          <h3 className={cardTitle}>{state?.kind === "quote" && state.refreshed ? "Quote refreshed." : "Your quote"}</h3>
          <QuoteTimer expiresAt={pending.expiresAt} remaining={remaining} />
        </div>
        <TicketPair quote={pending} />
        <form className="mt-3.5" method="post" action={action}>
          <input type="hidden" name="csrf" value={csrf} /><input type="hidden" name="request" value={confirmToken} />
          <button className="btn btn-slack btn-xl w-full cursor-pointer border-0">Confirm {pending.trade}</button>
        </form>
      </div>
      <details className="[border-top:1px_solid_var(--line)]">
        <summary className="flex min-h-11 cursor-pointer items-center px-4 text-[14px] font-extrabold text-text-2">Change trade</summary>
        {form}
      </details>
    </> : form}
  </section>;
}
