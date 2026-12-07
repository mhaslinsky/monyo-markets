import { activeTheme, getEntry, lobbyMarkets } from "@monyo-markets/contract";
import { recapTotals, resultFilters, settledResults, signed } from "@monyo-markets/contract/results";
import type { Result } from "@monyo-markets/contract/results";
import { renderMarket } from "@monyo-markets/site-server";
import { headers } from "next/headers";
import { connection } from "next/server.js";
import { cache, Suspense } from "react";
import type { ReactNode } from "react";
import { protectedSession } from "../../auth.ts";
import { currentSiteRequest } from "../../instrumentation-node.ts";
import { avatar, Icon } from "../lobby-cards.tsx";
import { LoadingWallet, Wallet } from "../site-chrome.tsx";
import { resultCard } from "./result-card.tsx";
import { ResultsShell } from "./results-shell.tsx";

export const metadata = { title: "Results · Monyo Markets" };

const readResultsSnapshot = cache(() => {
  const state = currentSiteRequest()?.results;
  if (!state) throw new Error("Missing results snapshot checked by proxy");
  return { state, now: Date.now() };
});

function ResultsHeading({ summary, recap }: { summary: ReactNode; recap?: ReactNode }) {
  return <section className="flex flex-col gap-3.5 wide:flex-row wide:items-end wide:justify-between" aria-labelledby="results-heading">
    <div>
      <span className="mb-2 inline-flex items-center gap-1.5 text-[11.5px] font-black tracking-[.16em] text-hype uppercase [&_.i]:size-[15px]">
        <Icon name="results" />Final scores</span>
      <h1 className="h1" id="results-heading">Results</h1>
      {summary}
    </div>
    {recap}
  </section>;
}

const tally = "ml-1.5 grid size-[22px] place-items-center rounded-[6px] text-[11px] font-black not-italic";

function Recap({ results }: { results: Result[] }) {
  const { counts, net } = recapTotals(results);
  return <div className={["flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-[16px] border border-gold-line bg-recap px-4 py-3",
    "wide:min-w-[440px] wide:px-[18px] wide:py-3.5"].join(" ")} aria-label="Your results">
    <span className="text-[11.5px] font-black tracking-[.12em] text-text-2 uppercase">Your results</span>
    <b className={`font-mono text-[26px] font-extrabold tracking-[-.03em] wide:text-[30px] ${net < 0 ? "text-no" : net > 0 ? "text-yes" : ""}`}>
      {signed.format(net)}</b>
    <span className="ml-auto flex items-center gap-1 font-mono text-[14px] font-extrabold">
      <i className={`${tally} bg-yes-fill text-[#03130b]`} aria-label="Wins">W</i>{counts.win}
      <i className={`${tally} bg-no-fill text-white`} aria-label="Losses">L</i>{counts.loss}
      <i className={`${tally} bg-locked-tint text-locked [box-shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--locked)_35%,transparent)]`}
        aria-label="Voids">V</i>{counts.void}
    </span>
  </div>;
}

async function Balance() {
  await connection();
  const access = protectedSession(await headers());
  if (access.refusal) return null;
  const { state } = readResultsSnapshot();
  const balance = getEntry(state.players, access.userId)?.balance ?? 1000;
  return <Wallet balance={balance} avatar={avatar(access.userId, access.directory.profiles, true)} />;
}

const empty = "mt-4 text-text-2";
const emptyGrid = [empty, "group-has-[#result-all:checked]/results:group-has-[.res]/grid:hidden",
  "group-has-[#result-bin:checked]/results:group-has-[[data-w=bin]]/grid:hidden",
  "group-has-[#result-choice:checked]/results:group-has-[[data-w=choice]]/grid:hidden",
  "group-has-[#result-void:checked]/results:group-has-[[data-w=void]]/grid:hidden"].join(" ");

async function Results() {
  await connection();
  const access = protectedSession(await headers());
  if (access.refusal) return null;
  const { state, now } = readResultsSnapshot();
  const { userId, directory: { profiles } } = access;
  const logError = (id: string, error: unknown) => console.error("Result render failed", id, error);
  const { views, results, dropped } = settledResults(state, userId, now, logError);
  const cards = results.flatMap((result, index) => {
    const markup = renderMarket(result.market.id, logError, () => resultCard(result, profiles, index === 0));
    return markup ? [{ result, markup }] : [];
  });
  const shown = cards.map(({ result }) => result);
  const voided = shown.filter(({ kind }) => kind === "void").length;
  return <ResultsShell theme={activeTheme(now, state.themeOverride)} entries={lobbyMarkets(state, now, views)}
    balance={<Suspense fallback={<LoadingWallet />}><Balance /></Suspense>}>
    <ResultsHeading recap={<Recap results={shown} />} summary={<>
      <p className="sub">{`${shown.length} settled · ${shown.length - voided} decided, ${voided} void`}</p>
      {(dropped > 0 || shown.length !== results.length) && <p className="sub">Some results couldn't be shown</p>}
    </>} />
    {shown.length ? <>
      <div className="chips chips-res" role="radiogroup" aria-label="Filter results">
        {resultFilters.map(([kind, label]) => <label className="chip" key={kind}>
          <input type="radio" name="result-filter" id={`result-${kind}`} defaultChecked={kind === "all"} />
          {`${label} `}<b>{kind === "all" ? shown.length : shown.filter((result) => result.kind === kind).length}</b>
        </label>)}
      </div>
      <div className="group/grid grid gap-3 wide:grid-cols-3 wide:items-start wide:gap-4">{cards.map(({ markup }) => markup)}
        <p className={emptyGrid}>No matching results</p></div>
    </> : <p className={empty}>No results yet</p>}
  </ResultsShell>;
}

export default function ResultsPage() {
  return <Suspense fallback={<ResultsShell><ResultsHeading summary={<p className="sub">Loading results</p>} /></ResultsShell>}>
    <Results />
  </Suspense>;
}
