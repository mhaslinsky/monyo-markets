import { isMarketId, number, oddsPercent } from "@monyo-markets/contract";
import type { SiteProfile } from "@monyo-markets/contract";
import { closingOdds, settlementDate, signed } from "@monyo-markets/contract/results";
import type { Result, ViewerResult } from "@monyo-markets/contract/results";
import Link from "next/link.js";
import { resolvePlayer } from "@monyo-markets/contract";
import { Player } from "../player.tsx";
import { Coin, Icon } from "../lobby-cards.tsx";

const check = <svg className="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M5 12.5 9.5 17 19 7.5" /></svg>;
const refund = <svg className="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4 3.5V8h4.5" /></svg>;
const bolt = <svg className="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.5 2 4 14h6.5L9.5 22 20 9.5h-6.5z" /></svg>;
const crown = <svg className="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 7.5 7.6 11 12 4.5l4.4 6.5L21 7.5l-1.8 11H4.8z" /><rect x="4.8" y="19.5" width="14.4" height="2" rx="1" /></svg>;

const viewerBox = "mt-3 flex items-center justify-between gap-2.5 rounded-[12px] px-3.5 py-2.5 text-[13.5px] font-extrabold";
const viewerLine = "flex items-center gap-[7px] [&_.i]:size-[17px]";
const neutral = `${viewerBox} bg-locked-tint text-text-2`;
const winShadow = "[box-shadow:inset_0_0_0_1.5px_var(--win-fill),0_0_26px_color-mix(in_srgb,var(--win-fill)_22%,transparent)]";
const choiceWinShadow = "[box-shadow:inset_0_0_0_1.5px_var(--win-fill),0_0_24px_color-mix(in_srgb,var(--win-fill)_22%,transparent)]";

function ViewerOutcome({ kind, net, featured }: ViewerResult & { featured: boolean }) {
  const place = featured ? "wide:col-start-2 wide:row-start-5" : "";
  if (kind === "void") return <div className={`${neutral} ${place}`}><span className={viewerLine}>{refund}Your trades were reversed</span></div>;
  if (kind === "none") return <div className={`${neutral} ${place}`}>You didn’t trade</div>;
  if (kind === "even") return <div className={`${neutral} ${place}`}>You broke even</div>;
  return <div className={`${viewerBox} ${place} ${kind === "win"
    ? "bg-you-win text-[#03130b] [box-shadow:0_8px_22px_color-mix(in_srgb,var(--yes-fill)_28%,transparent)]"
    : "bg-no-tint text-no"}`}>
    <span className={viewerLine}>{kind === "win" ? <><Icon name="results" />You won</> : "You lost"}</span>
    <b className="font-mono text-[20px]">{kind === "win" ? signed.format(net) : number.format(-net)}</b>
  </div>;
}

function ClosingOdds({ market, odds, winner, featured }: Result & { featured: boolean }) {
  const place = featured ? "wide:col-start-2 wide:row-[1/5] wide:self-center" : "";
  if (!winner) return <div className={`mt-3.5 rounded-[12px] bg-void-box p-4 text-center ${place}`}>
    <span className={["void-stamp inline-block rounded-[8px] border-[2.5px] border-locked bg-surface px-3.5 py-[3px] text-[22px] font-black",
      "tracking-[.08em] text-locked uppercase italic [transform:rotate(-3deg)]"].join(" ")}>VOID</span>
    <p className="mt-2 text-[13.5px] font-bold text-text-2">All trades reversed</p>
  </div>;
  const ranked = closingOdds(odds, winner);
  if (market.choices) return <div className={`flex flex-col gap-1.5 ${place}`}>
    {ranked.map((item) => {
      const won = item === winner;
      return <div key={item.label} className={`${item.color} flex flex-wrap items-center gap-x-[9px] gap-y-1 rounded-[10px] px-3 py-1.5 ${won
        ? `min-h-[50px] bg-res-win opacity-100 ${choiceWinShadow}` : "min-h-[38px] bg-surface-2 opacity-60"}`}>
        {won ? <span className="inline-flex text-win [&_.i]:size-5">{crown}</span> : <span className="ch-dot" />}
        <span className={`min-w-0 font-extrabold wrap-anywhere ${won ? "text-[16px]" : "text-[14px]"}`}>{item.label}</span>
        {won && <span className="rounded-[6px] bg-win-fill px-[7px] py-[3px] text-[10px] font-black tracking-[.12em] text-[#2a1d00] uppercase">Winner</span>}
        <span className={`ml-auto font-mono font-extrabold ${won ? "text-[22px]" : "text-[15px] line-through"}`}>{`${oddsPercent(item.price)}%`}</span>
      </div>;
    })}
    <span className="text-[11.5px] text-text-3">Odds at close</span>
  </div>;
  return <div className={`grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-2 ${place}`}>
    {ranked.map((item) => {
      const won = item === winner;
      const side = !won ? "text-text-2" : item.color === "res-yes" ? "text-yes" : item.color === "res-no" ? "text-no" : "text-text-2";
      return <div key={item.label} className={`res-tile ${won ? `res-win bg-res-win ${winShadow}`
        : "justify-end bg-surface-2 opacity-55 [box-shadow:inset_0_0_0_1px_var(--line)]"} ${item.color} relative flex flex-col rounded-[12px] px-3.5 py-3`}>
        {won && <span className="mb-1 inline-flex items-center gap-1 text-[10px] font-black tracking-[.12em] text-win uppercase [&_.i]:size-[13px]">
          {crown}Winner</span>}
        <span className={`res-side text-[13px] font-black tracking-[.12em] ${side}`}>{item.label}</span>
        <span className={`res-px font-mono text-[34px]/[1.05] font-extrabold tracking-[-.04em] ${featured ? "wide:text-[52px]" : ""} ${won
          ? "" : "line-through decoration-2"}`}>{oddsPercent(item.price)}<small className="text-[.55em] opacity-80">%</small></span>
        <span className="font-mono text-[11.5px] text-text-2">at close</span>
      </div>;
    })}
  </div>;
}

export function resultCard(result: Result, profiles: ReadonlyMap<string, SiteProfile>, featured: boolean) {
  const { market, kind, winner, paid, viewer, settledAt, badge } = result;
  return <article key={market.id} className={["res relative overflow-hidden rounded-[18px] border bg-surface p-4 [box-shadow:var(--shadow)]",
    winner ? "border-win-line" : "border-line",
    featured ? "wide:col-span-full wide:grid wide:grid-cols-[minmax(0,1fr)_minmax(0,440px)] wide:grid-rows-[auto_auto_auto_1fr_auto] wide:gap-x-8 wide:px-[26px] wide:py-[22px]" : "",
    "group-has-[#result-bin:checked]/results:not-data-[w=bin]:hidden! group-has-[#result-choice:checked]/results:not-data-[w=choice]:hidden!",
    "group-has-[#result-void:checked]/results:not-data-[w=void]:hidden!"].join(" ")} data-w={kind}>
    {featured && winner && <span className="results-confetti" aria-hidden="true" />}
    <div className={`relative flex flex-wrap items-center gap-1.5 ${featured ? "wide:col-start-1 wide:row-start-1" : ""}`}>
      {winner ? <span className="pill bg-win-fill text-[#2a1d00]">{check}Final</span>
        : <span className="pill bg-locked-tint text-locked [box-shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--locked)_40%,transparent)]">{refund}Void</span>}
      {badge === "favorite" && <span className="pill pill-fav bg-surface-3 text-text-2">Favorite won</span>}
      {badge === "upset" && <span className={["pill pill-upset bg-[linear-gradient(90deg,var(--hype),var(--hype-2))] text-white animate-upset-shake",
        "[box-shadow:0_0_16px_color-mix(in_srgb,var(--hype-2)_40%,transparent)]"].join(" ")}>{bolt}Upset</span>}
      {Number.isFinite(settledAt) && <span className="ml-auto font-mono text-[12.5px] text-text-3">{`Settled ${settlementDate.format(settledAt)}`}</span>}
    </div>
    <h2 className={`res-q mt-2 mb-1 text-[19px]/[1.22] font-extrabold wrap-anywhere ${featured
      ? "wide:col-start-1 wide:row-start-2 wide:text-[32px]/[1.08] wide:font-black wide:tracking-[-.02em] wide:italic" : ""}`}>
      {isMarketId(market.id) ? <Link className="flex min-h-11 items-center text-text no-underline hover:underline" href={`/markets/${market.id}`}>
        {market.question}</Link> : market.question}</h2>
    <div className={`res-by flex flex-wrap items-center gap-2 text-[13px] text-text-2 ${featured ? "wide:col-start-1 wide:row-start-3" : ""}`}>
      <Player player={resolvePlayer(market.creatorId, profiles)} prefix="by " />
      {market.choices && <span className="chip-kind">Multiple choice</span>}
    </div>
    {winner && <div className={["stamp mt-3.5 mb-3 inline-flex max-w-full items-center gap-2 rounded-[10px] bg-stamp py-1.5 pr-3.5 pl-2.5 text-[21px]",
      "font-black tracking-[-.01em] text-[#2a1d00] uppercase italic wrap-anywhere [transform:rotate(-2deg)] animate-stamp-slam [&_.i]:size-[22px]",
      "[box-shadow:0_8px_24px_color-mix(in_srgb,var(--win-fill)_35%,transparent)]",
      featured ? "wide:col-start-1 wide:row-start-4 wide:mt-[18px] wide:self-start wide:justify-self-start wide:text-[30px]" : ""].join(" ")}>
      <Icon name="results" />{`${winner.label} wins`}</div>}
    <ClosingOdds {...result} featured={featured} />
    {winner && <p className={`mt-3 flex items-center gap-[7px] text-[13px] text-text-2 [&_.i]:size-[18px] ${featured
      ? "wide:col-start-1 wide:row-start-5 wide:self-center" : ""}`}>
      <Coin /><span>Paid out <b className="font-mono text-win">{number.format(paid)}</b>{` credits to ${winner.label} holders`}</span></p>}
    <ViewerOutcome {...viewer} featured={featured} />
  </article>;
}
