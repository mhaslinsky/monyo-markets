import { activeTheme, getEntry, lobbyMarkets, number } from "@monyo-markets/contract";
import { recapTotals, resultFilters, settledResults, signed } from "@monyo-markets/contract/results";
import type { Result } from "@monyo-markets/contract/results";
import { renderMarket } from "@monyo-markets/site-server";
import { headers } from "next/headers";
import { connection } from "next/server.js";
import { cache, Suspense } from "react";
import type { ReactNode } from "react";
import { protectedSession } from "../../auth.ts";
import { currentSiteRequest } from "../../instrumentation-node.ts";
import { avatar, Coin, Icon } from "../lobby-cards.tsx";
import { resultCard } from "./result-card.tsx";
import { LoadingBalance, ResultsShell } from "./results-shell.tsx";

export const metadata = { title: "Results · Monyo Markets" };

const readResultsSnapshot = cache(() => {
  const state = currentSiteRequest()?.results;
  if (!state) throw new Error("Missing results snapshot checked by proxy");
  return { state, now: Date.now() };
});

function ResultsHeading({ summary, recap }: { summary: ReactNode; recap?: ReactNode }) {
  return <section className="res-head" aria-labelledby="results-heading">
    <div className="res-title">
      <span className="kicker"><Icon name="results" />Final scores</span>
      <h1 className="h1" id="results-heading">Results</h1>
      {summary}
    </div>
    {recap}
  </section>;
}

function Recap({ results }: { results: Result[] }) {
  const { counts, net } = recapTotals(results);
  return <div className="recap" aria-label="Your results">
    <span className="recap-l">Your results</span>
    <b className={`recap-net${net < 0 ? " res-neg" : net > 0 ? " res-pos" : ""}`}>{signed.format(net)}</b>
    <span className="recap-rec">
      <i className="fw" aria-label="Wins">W</i>{counts.win}
      <i className="fl" aria-label="Losses">L</i>{counts.loss}
      <i className="fv" aria-label="Voids">V</i>{counts.void}
    </span>
  </div>;
}

async function Balance() {
  await connection();
  const access = protectedSession(await headers());
  if (access.refusal) return null;
  const { state } = readResultsSnapshot();
  const balance = getEntry(state.players, access.userId)?.balance ?? 1000;
  return <a className="wallet" href="/me"><Coin /><span className="wallet-n">{number.format(balance)}</span>
    <span className="wallet-u">credits</span>{avatar(access.userId, access.directory.profiles, true)}</a>;
}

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
    balance={<Suspense fallback={<LoadingBalance />}><Balance /></Suspense>}>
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
      <div className="res-grid">{cards.map(({ markup }) => markup)}<p className="res-empty">No matching results</p></div>
    </> : <p className="res-empty">No results yet</p>}
  </ResultsShell>;
}

export default function ResultsPage() {
  return <Suspense fallback={<ResultsShell><ResultsHeading summary={<p className="sub">Loading results</p>} /></ResultsShell>}>
    <Results />
  </Suspense>;
}
