import { buyFill, DEFAULT_MARKET_LIQUIDITY, marketBuyCap, number, oddsPercent, priceBasisPoints } from "@monyo-markets/contract";
import { Fragment, Suspense } from "react";
import { readSitePage } from "../../../site-page-request.ts";
import { Bonyo } from "../../bonyo.tsx";
import { RefreshOnShow } from "../../refresh-on-show.tsx";
import { ShellData } from "../../site-frame.tsx";
import { faq, patchNotes } from "@monyo-markets/site-server";
import { PageMain } from "../page-main.tsx";
import { PatchNoteList } from "../patch-note-list.tsx";
import { glossary } from "../term-info.tsx";
import { faqPath, whatsNewPath } from "../../site-route.ts";

const views = [[faqPath, "FAQ"], [whatsNewPath, "What's New"]] as const;
const pill = "chip no-underline aria-[current=page]:border-text! aria-[current=page]:bg-text! aria-[current=page]:text-bg! focus-visible:outline-3 focus-visible:-outline-offset-4 focus-visible:outline-hype";

const terms = Object.keys(faq) as (keyof typeof faq)[];
const extraLabels = { "weekly-drop": "Weekly drop", "market-odds": "Market rules" };
const card = "border border-line bg-surface shadow-card";
const kicker = "block text-[10.5px] font-black tracking-[.14em] uppercase";
const cell = "rounded-[12px] bg-surface-2 px-3 py-2.5 [box-shadow:inset_0_0_0_1px_var(--line)]";
const amount = "mt-0.5 block font-mono text-[26px]/[1] font-extrabold tracking-[-.03em]";
const outcome = "rounded-[10px] px-3 py-[9px]";

const startingShares = { YES: 0, NO: 0 };
const startingOdds = oddsPercent(priceBasisPoints(startingShares.YES - startingShares.NO, DEFAULT_MARKET_LIQUIDITY));
const example = buyFill(startingShares, "YES", 10, DEFAULT_MARKET_LIQUIDITY);

const exampleCap = marketBuyCap(DEFAULT_MARKET_LIQUIDITY);
const cappedBuy = buyFill(startingShares, "YES", exampleCap, DEFAULT_MARKET_LIQUIDITY);
const oddsAfterCappedBuy = oddsPercent(priceBasisPoints(cappedBuy.shares, DEFAULT_MARKET_LIQUIDITY));

function WorkedTrade() {
  return <section className={`${card} mb-1 rounded-[16px] bg-[radial-gradient(360px_160px_at_100%_0%,color-mix(in_srgb,var(--hype)_16%,transparent),transparent_70%)] p-4 wide:col-span-2 wide:col-start-2 wide:row-start-1 wide:mb-0`} aria-labelledby="worked-trade">
    <h2 id="worked-trade" className={`${kicker} mb-2.5 text-[11.5px] tracking-[.16em] text-hype`}>One trade, start to finish</h2>
    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
      <div className={cell}>
        <small className={`${kicker} text-text-3`}>You spend</small>
        <b className={amount}>{example.credits}</b>
        <span className="mt-[3px] block text-[12.5px] font-extrabold text-text-2">credits</span>
      </div>
      <span className="text-[20px] text-text-3" aria-hidden="true">→</span>
      <div className={cell}>
        <small className={`${kicker} text-text-3`}>You get</small>
        <b className={`${amount} text-yes`}>{example.shares}</b>
        <span className="mt-[3px] block text-[12.5px] font-extrabold text-text-2">YES shares</span>
      </div>
    </div>
    <div className="mt-2 grid grid-cols-2 gap-2">
      <div className={`${outcome} bg-yes-tint text-yes`}>
        <small className={`${kicker} opacity-85`}>If YES wins</small>
        <b className="mt-0.5 block font-mono text-[18px] font-extrabold">{example.shares} credits</b>
      </div>
      <div className={`${outcome} bg-no-tint text-no`}>
        <small className={`${kicker} opacity-85`}>If NO wins</small>
        <b className="mt-0.5 block font-mono text-[18px] font-extrabold">0 credits</b>
      </div>
    </div>
    <p className="mt-2.5 text-[13px] text-text-2">Each share pays 1 credit if its side wins. Starting at {startingOdds}% YES, {example.credits} credits buys {example.shares} shares.</p>
    <p className="mt-2 text-[13px] text-text-2">
      On a new YES/NO market, a {number.format(exampleCap)}-credit buy takes YES from 50% to about {oddsAfterCappedBuy}%.
    </p>
  </section>;
}

async function FaqShell() {
  const { display } = await readSitePage();
  return <ShellData display={display} />;
}

function BonyoCard() {
  return <article id="bonyo" className={`${card} grid scroll-mt-[110px] grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-[14px] border-[color-mix(in_srgb,var(--hype)_35%,var(--line))] bg-[radial-gradient(260px_180px_at_100%_100%,color-mix(in_srgb,var(--hype)_14%,transparent),transparent_70%)] px-4 pt-3.5 pb-1.5 wide:col-start-1 wide:row-span-2 wide:row-start-1 wide:grid-cols-1 wide:justify-items-center wide:bg-[radial-gradient(300px_240px_at_50%_0%,color-mix(in_srgb,var(--hype)_18%,transparent),transparent_70%)] wide:px-[18px] wide:pt-[18px] wide:pb-2`}>
    <div className="pb-2 wide:justify-self-stretch wide:pb-2.5">
      <span className={`${kicker} text-hype`}>Bonyo</span>
      <h2 className="mt-[3px] text-[17px]/[1.25] font-black tracking-[-.01em]">Who’s the tree?</h2>
      <p className="mt-[5px] text-[14.5px]/[1.5] text-text-2 wide:text-[14px]">
        Bonyo is a bonsai and a money tree: he wants to watch your future grow. He nags about closing markets and gloats after trades.
      </p>
    </div>
    <Bonyo className="mr-[-6px] self-end [--bonyo-height:136px] wide:order-first wide:mr-0 wide:mb-2.5 wide:[--bonyo-height:190px]" />
  </article>;
}

function FaqCard({ term }: { term: keyof typeof faq }) {
  const label = term === "weekly-drop" || term === "market-odds" ? extraLabels[term] : glossary[term].label;
  return <article id={term} className={`${card} scroll-mt-[110px] rounded-[14px] px-4 py-3.5 wide:px-[18px] ${term === "bankruptcy" ? "wide:col-start-1 wide:row-start-3 wide:self-start" : ""}`}>
    <span className={`${kicker} text-hype`}>{label}</span>
    <h2 className="mt-[3px] text-[17px]/[1.25] font-black tracking-[-.01em]">{faq[term].title}</h2>
    <p className="mt-[5px] text-[14.5px]/[1.5] text-text-2 wide:text-[14px] [&_b]:font-extrabold [&_b]:text-text">{faq[term].answer.map((span, index) => typeof span === "string"
      ? <Fragment key={index}>{span}</Fragment> : <b key={index}>{span.bold}</b>)}</p>
    {term === "closes" && <p id="teaming-rule" className="mt-2 scroll-mt-[110px] text-[14.5px]/[1.5] text-text-2 wide:text-[14px]">
      Teaming up so one player loses credits to another isn't allowed. Moderators reverse it.
    </p>}
  </article>;
}

function FaqCards() {
  return <div className="grid gap-2.5 wide:grid-cols-[minmax(240px,300px)_repeat(2,minmax(0,1fr))] wide:grid-rows-[max-content_auto_1fr] wide:gap-3">
    <WorkedTrade />
    <BonyoCard />
    <div className="grid gap-2.5 wide:col-span-2 wide:col-start-2 wide:row-span-2 wide:row-start-2 wide:grid-cols-2 wide:self-start wide:gap-3">
      {terms.filter(term => term !== "bankruptcy").map(term => <FaqCard key={term} term={term} />)}
    </div>
    <FaqCard term="bankruptcy" />
  </div>;
}

export function FaqView({ path = faqPath, noScript = false }: { path?: (typeof views)[number][0]; noScript?: boolean }) {
  return <PageMain>
    {!noScript && <><RefreshOnShow /><Suspense fallback={null}><FaqShell /></Suspense></>}
    <h1 className="h1">FAQ</h1>
    <nav className="chips chips-res" aria-label="FAQ views">
      {views.map(([href, label]) => <a key={href} href={href} className={pill} aria-current={href === path ? "page" : undefined}>{label}</a>)}
    </nav>
    {path === whatsNewPath ? <section aria-labelledby="whats-new" className={`${card} rounded-[16px] p-4`}>
      <h2 id="whats-new" className="mb-2 text-lg font-black">What's New</h2>
      <PatchNoteList entries={patchNotes} />
    </section> : <FaqCards />}
  </PageMain>;
}
