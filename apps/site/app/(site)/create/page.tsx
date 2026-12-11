import { getEntry, parlayCriteria, status, view } from "@monyo-markets/contract";
import { CREATE_COOKIE, CREATE_SUBMIT_PATH, createActionForm, easternDateTime } from "@monyo-markets/site-server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { marketCreation } from "../../../create.ts";
import { readSitePage } from "../../../site-page-request.ts";
import { PageMain } from "../page-main.tsx";
import { CreateForm } from "./create-form.tsx";

export const metadata = { title: "Create a market · Monyo Markets" };

async function MarketForm() {
  const request = await readSitePage();
  if ("error" in request) throw request.error;
  const { config, access, displayPlayer, state, now } = request;
  if (!config.action || !access || !state) notFound();
  const creation = marketCreation();
  const draft = creation.readDraft(access.session, access.cookies.get(CREATE_COOKIE));
  const conditionOptions = Object.values(state.markets)
    .filter(market => !market.condition && !market.legs && status(market, now) === "open")
    .flatMap(market => {
      const excludedPlayers = market.excludedIds.map(displayPlayer);
      const close = easternDateTime(Date.parse(market.closeAt));
      const decide = easternDateTime(Math.ceil(Date.parse(market.decideAt ?? market.closeAt) / 60_000) * 60_000);
      const { priceBasisPoints } = view(market, now);
      return (market.choices ?? ["YES", "NO"]).map(outcome => ({
        value: `${market.id}:${outcome}`, label: `${outcome} · ${market.question}`, excludedPlayers, close, decide,
        price: priceBasisPoints[outcome],
        link: { marketId: market.id, outcome },
      }));
    });
  const draftMarketId = draft?.values.conditionMarketId;
  const draftOutcome = draft?.values.conditionOutcome;
  const draftCondition = draftMarketId || draftOutcome ? `${draftMarketId ?? ""}:${draftOutcome ?? ""}` : undefined;
  const unavailable = draftCondition && !conditionOptions.some(option => option.value === draftCondition)
    ? [draftMarketId && getEntry(state.markets, draftMarketId)?.question, draftOutcome].filter(Boolean).join(" · ")
    : undefined;
  const draftLegs = draft?.values.legs?.map(({ marketId, outcome }) => {
    const value = `${marketId}:${outcome}`;
    return conditionOptions.some(option => option.value === value) ? { value }
      : { value: "", unavailable: [getEntry(state.markets, marketId)?.question, outcome].filter(Boolean).join(" · ") };
  });
  const { members } = access.directory;
  const players = [...new Set([...members, ...(draft?.values.excludedIds ?? [])])]
    .filter(id => id !== access.userId && /^[UW][A-Z0-9]{1,31}$/.test(id))
    .map(displayPlayer)
    .sort((left, right) => left.name.localeCompare(right.name));

  return <CreateForm action={CREATE_SUBMIT_PATH} csrf={createActionForm(config).token(access.session)}
    request={draft?.request ?? creation.requestToken(access.session)} creator={displayPlayer(access.userId)} players={players} draft={draft}
    conditionOptions={conditionOptions} initialCondition={unavailable !== undefined ? "" : draftCondition ?? "none"}
    unavailable={unavailable} draftLegs={draftLegs} parlayRules={parlayCriteria()} />;
}

export default function CreatePage() {
  return <PageMain>
    <a href="/" className="text-sm font-bold text-text-2">‹ Markets</a>
    <h1 className="h1 mt-3 mb-4">Create a market</h1>
    <Suspense fallback={<p>Loading…</p>}><MarketForm /></Suspense>
  </PageMain>;
}
