import { oddsPercent, payout } from "@monyo-markets/contract";
import Link from "next/link.js";
import { TermInfo } from "./term-info.tsx";

export function ChoiceOddsRow({ label, price, color, favorite, final, marketHref, showPayoutInfo }: {
  label: string; price: number; color: string; favorite: boolean; final: boolean;
  marketHref?: string; showPayoutInfo?: boolean;
}) {
  return <div className={`ch-row ${color}`}>
    <svg className="ch-fill" viewBox="0 0 10000 1" preserveAspectRatio="none" aria-hidden="true"><rect width={price} height="1" /></svg>
    <span className="ch-name"><span className="ch-dot" /><span title={label} className="ch-label">{label}</span></span>
    <span className="ch-stats">
      {favorite && <span className="ch-fav">Fav</span>}
      <b className="ch-px">{oddsPercent(price)}<small>%</small></b>
      <span className="ch-mult">{final ? "final" : payout(price)}</span>
      {showPayoutInfo && <TermInfo term="payout" className="ch-payout-info" />}
    </span>
    {marketHref && <Link className="ch-market-link" href={marketHref} title={label} aria-hidden="true" tabIndex={-1} />}
  </div>;
}
