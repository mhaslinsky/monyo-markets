import { buyFill, DEFAULT_MARKET_LIQUIDITY, oddsPercent, priceBasisPoints } from "@monyo-markets/contract";
import { Suspense } from "react";
import { readSitePage } from "../../../site-page-request.ts";
import { Bonyo } from "../../bonyo.tsx";
import { RefreshOnShow } from "../../refresh-on-show.tsx";
import { ShellData } from "../../site-frame.tsx";
import type { GlossaryTerm } from "@monyo-markets/site-server/profile-content";
import { PageMain } from "../page-main.tsx";
import { glossary } from "../term-info.tsx";

export const metadata = { title: "FAQ · Monyo Markets" };

const questions = {
  credits: {
    title: "Is any of this money?",
    answer: <>No. Credits are play money for this game only. Everyone gets <b>+100 a week</b>.</>,
  },
  shares: {
    title: "What am I buying?",
    answer: <>Shares in one answer. A share pays <b>1 credit</b> if its answer wins and <b>0</b> if it loses.</>,
  },
  price: {
    title: "What does 53% mean?",
    answer: <>It’s the price of one share and the crowd’s best guess. A 53% YES share costs about <b>0.53 credits</b>.</>,
  },
  payout: {
    title: "How much can I win?",
    answer: <>“Pays 1.89x” means about <b>1.89 credits back per credit spent</b> at today’s price if you win. Your quote shows exactly how many shares you’ll get.</>,
  },
  spread: {
    title: "Can I sell early?",
    answer: <>Yes, any time before the close; the house always quotes a price. Buys round up and sells round down, so selling straight back costs <b>about 1 credit</b>.</>,
  },
  closes: {
    title: "When does betting stop?",
    answer: <>At the market’s close time. After that, no trades. It waits for a result.</>,
  },
  settled: {
    title: "Who decides the result?",
    answer: <>The creator or an admin picks the winner, and winning shares pay out. Only an admin can void a market, which cancels it and undoes every trade.</>,
  },
  bankruptcy: {
    title: "What if I go broke?",
    answer: <>You can <b>reset to 500</b> once a month if you have under 50 credits and hold no shares in markets still waiting for a result. It adds a skull on the leaderboard.</>,
  },
} satisfies Record<GlossaryTerm, { title: string; answer: React.JSX.Element }>;

const terms = Object.keys(questions) as GlossaryTerm[];
const card = "border border-line bg-surface shadow-card";
const kicker = "block text-[10.5px] font-black tracking-[.14em] uppercase";
const chip = "inline-flex min-h-11 shrink-0 items-center rounded-full border border-line bg-surface px-[15px] text-[13.5px] font-extrabold text-text-2 no-underline hover:border-line-2 hover:text-text";
const cell = "rounded-[12px] bg-surface-2 px-3 py-2.5 [box-shadow:inset_0_0_0_1px_var(--line)]";
const amount = "mt-0.5 block font-mono text-[26px]/[1] font-extrabold tracking-[-.03em]";
const outcome = "rounded-[10px] px-3 py-[9px]";

const startingShares = { YES: 12, NO: 0 };
const startingOdds = oddsPercent(priceBasisPoints(startingShares.YES - startingShares.NO, DEFAULT_MARKET_LIQUIDITY));
const example = buyFill(startingShares, "YES", 10, DEFAULT_MARKET_LIQUIDITY);

function WorkedTrade() {
  return <section className={`${card} rounded-[16px] bg-[radial-gradient(360px_160px_at_100%_0%,color-mix(in_srgb,var(--hype)_16%,transparent),transparent_70%)] p-4`} aria-labelledby="worked-trade">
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
  </section>;
}

async function FaqShell() {
  const { display } = await readSitePage();
  return <ShellData display={display} />;
}

function BonyoCard() {
  return <article id="bonyo" className={`${card} grid scroll-mt-[110px] grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-[14px] border-[color-mix(in_srgb,var(--hype)_35%,var(--line))] bg-[radial-gradient(260px_180px_at_100%_100%,color-mix(in_srgb,var(--hype)_14%,transparent),transparent_70%)] px-4 pt-3.5 pb-1.5 wide:sticky wide:top-[122px] wide:row-span-4 wide:grid-cols-1 wide:justify-items-center wide:self-start wide:bg-[radial-gradient(300px_240px_at_50%_0%,color-mix(in_srgb,var(--hype)_18%,transparent),transparent_70%)] wide:px-[18px] wide:pt-[18px] wide:pb-2`}>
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

export default function FaqPage() {
  return <PageMain>
    <RefreshOnShow />
    <Suspense fallback={null}><FaqShell /></Suspense>
    <div className="mb-3.5 grid gap-3.5 wide:mb-[18px] wide:grid-cols-[minmax(0,1fr)_500px] wide:items-center wide:gap-7">
      <div className="min-w-0">
        <h1 className="h1">FAQ</h1>
        <nav aria-label="Jump to a term" className="-mx-4 mt-3.5 flex gap-2 overflow-x-auto px-4 py-0.5 [scrollbar-width:none] wide:mx-0 wide:mt-[18px] wide:flex-wrap wide:px-0">
          {terms.map(term => <a key={term} href={`#${term}`}
            className={chip}>
            {glossary[term].label}
          </a>)}
          <a href="#bonyo" className={chip}>Bonyo</a>
        </nav>
      </div>
      <WorkedTrade />
    </div>
    <div className="grid gap-2.5 wide:grid-cols-[minmax(240px,300px)_repeat(2,minmax(0,1fr))] wide:gap-3">
      <BonyoCard />
      {terms.map(term => <article key={term} id={term} className={`${card} scroll-mt-[110px] rounded-[14px] px-4 py-3.5 wide:px-[18px]`}>
        <span className={`${kicker} text-hype`}>{glossary[term].label}</span>
        <h2 className="mt-[3px] text-[17px]/[1.25] font-black tracking-[-.01em]">{questions[term].title}</h2>
        <p className="mt-[5px] text-[14.5px]/[1.5] text-text-2 wide:text-[14px] [&_b]:font-extrabold [&_b]:text-text">{questions[term].answer}</p>
      </article>)}
    </div>
  </PageMain>;
}
