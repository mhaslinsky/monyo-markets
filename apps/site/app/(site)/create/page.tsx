import { findEvent, findMarket, isEventEnded, parlayCriteria, status, view } from "@monyo-markets/contract";
import { CREATE_COOKIE, CREATE_SUBMIT_PATH, createActionForm, easternDateTime } from "@monyo-markets/site-server";
import { cardArtDrawing } from "@monyo-markets/site-server/lobby-card-art";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { marketCreation } from "../../../create.ts";
import { readSitePage } from "../../../site-page-request.ts";
import { PageMain } from "../page-main.tsx";
import { CreateForm } from "./create-form.tsx";

export const metadata = { title: "Create a market · Monyo Markets" };

type CreateQuery = Promise<{ event?: string | string[]; parlay?: string | string[] }>;

async function MarketForm({ searchParams }: { searchParams: CreateQuery }) {
  const [request, query] = await Promise.all([readSitePage(), searchParams]);
  if ("error" in request) throw request.error;
  const { config, access, displayPlayer, state, now } = request;
  if (!config.action || !access || !state) notFound();
  const creation = marketCreation();
  // A direct create link starts a new form even while a refused draft is still recoverable.
  const freshEntry = query.event !== undefined || query.parlay !== undefined;
  const draft = freshEntry ? undefined : creation.readDraft(access.session, access.cookies.get(CREATE_COOKIE));
  const events = Object.values(state.events ?? {}).filter(event => event.kind === "event" && !isEventEnded(event, now))
    .sort((left, right) => left.name.localeCompare(right.name))
    .map(({ id, kind, name, description }) => ({ id, kind, name, description }));
  const requestedEvent = draft ? draft.values.eventId : query.event;
  const eventId = events.find(event => event.id === requestedEvent)?.id ?? "";
  const marketOptions = Object.values(state.markets)
    .filter(market => !market.deletedAt && !market.condition && !market.legs && status(market, now) === "open")
    .map(market => {
      const excludedPlayers = market.excludedIds.map(displayPlayer);
      const close = easternDateTime(Date.parse(market.closeAt));
      const decide = easternDateTime(Math.ceil(Date.parse(market.decideAt ?? market.closeAt) / 60_000) * 60_000);
      const { priceBasisPoints } = view(market, now);
      const event = findEvent(state, market.eventId);
      return {
        id: market.id, question: market.question, excludedPlayers, close, decide,
        event: event ? { id: event.id, kind: event.kind, name: event.name } : undefined,
        choices: (market.choices ?? ["YES", "NO"]).map(outcome => ({
          value: `${market.id}:${outcome}`, outcome, price: priceBasisPoints[outcome],
        })),
      };
    });
  const optionValues = new Set(marketOptions.flatMap(market => market.choices.map(choice => choice.value)));
  const draftMarketId = draft?.values.conditionMarketId;
  const draftOutcome = draft?.values.conditionOutcome;
  const draftCondition = draftMarketId || draftOutcome ? `${draftMarketId ?? ""}:${draftOutcome ?? ""}` : undefined;
  const unavailable = draftCondition && !optionValues.has(draftCondition)
    ? [draftMarketId && findMarket(state, draftMarketId)?.question, draftOutcome].filter(Boolean).join(" · ")
    : undefined;
  const draftLegs = draft?.values.legs?.map(({ marketId, outcome }) => {
    const value = `${marketId}:${outcome}`;
    return optionValues.has(value) ? { value }
      : { value, unavailable: [findMarket(state, marketId)?.question, outcome].filter(Boolean).join(" · ") };
  });
  const { members } = access.directory;
  const players = [...new Set([...members, ...(draft?.values.excludedIds ?? [])])]
    .filter(id => id !== access.userId && /^[UW][A-Z0-9]{1,31}$/.test(id))
    .map(displayPlayer)
    .sort((left, right) => left.name.localeCompare(right.name));

  return <CreateForm key={JSON.stringify([query.event, query.parlay])}
    action={CREATE_SUBMIT_PATH} csrf={createActionForm(config).token(access.session)}
    request={draft?.request ?? creation.requestToken(access.session)} creator={displayPlayer(access.userId)} players={players} draft={draft}
    marketOptions={marketOptions} initialCondition={unavailable !== undefined ? "" : draftCondition ?? "none"}
    unavailable={unavailable} draftLegs={draftLegs} initialParlay={draft ? Boolean(draftLegs) : query.parlay === "1"}
    events={events} initialEventId={eventId} parlayRules={parlayCriteria()}
    previewArt={cardArtDrawing({ art: "neutral", question: "" }).drawing} />;
}

export default function CreatePage({ searchParams }: { searchParams: CreateQuery }) {
  return <PageMain className="pt-0! wide:pt-3!">
    <Suspense fallback={<h1 className="h1">Create a market</h1>}><MarketForm searchParams={searchParams} /></Suspense>
  </PageMain>;
}
