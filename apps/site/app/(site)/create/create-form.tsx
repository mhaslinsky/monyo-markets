"use client";

import type { EventRecord, MarketLink, PlayerDisplay } from "@monyo-markets/contract";
import { DEFAULT_MARKET_LIQUIDITY, parlayOpeningGap, priceBasisPoints } from "@monyo-markets/contract/pricing";
import type { CreateDraft } from "@monyo-markets/site-server";
import { eventPath } from "../../event-links.tsx";
import { Icon } from "../../site-icons.tsx";
import { Player } from "../player.tsx";
import { Fragment, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { CreateEventChip, CreateEventIcon, ParlayPicker } from "./parlay-picker.tsx";
import type { CreateMarketOption, LegSelection, MarketEvent } from "./parlay-picker.tsx";

const blank: CreateDraft["values"] = { question: "", criteria: "", marketKind: "binary", choices: "", close: "", decide: "", excludedIds: [] };
const card = "min-w-0 overflow-hidden rounded-[17px] border border-line bg-surface shadow-card";
const section = "grid gap-2.5 p-3.5 wide:px-5 wide:py-4";
const heading = "text-lg/none font-black tracking-[-.025em] uppercase italic text-text wide:text-xl/none";
const field = "grid min-w-0 gap-1.5 text-sm font-bold text-text-2";
const control = "min-h-11 w-full min-w-0 rounded-[10px] border border-line-2 bg-surface-2 px-3 py-2 [font-family:inherit] font-medium text-text focus-visible:outline-2 focus-visible:outline-hype";
const segment = "flex min-h-11 cursor-pointer items-center gap-2 rounded-[10px] border border-line-2 px-3 py-2 text-sm font-bold has-[:checked]:border-hype has-[:checked]:bg-hype/5";
const detailsBox = "rounded-[10px] border border-line bg-surface-2";
const summary = "flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm font-bold text-text-2";
const previewPlayerLink = "inline-flex min-h-11 min-w-11 items-center wide:min-h-0 wide:min-w-0";
const date = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});

function previewTime(value: string) {
  const instant = Date.parse(`${value}Z`);
  return Number.isFinite(instant) ? `${date.format(instant)} ET` : "Choose a time";
}

type ConditionOption = {
  value: string;
  label: string;
  excludedPlayers: PlayerDisplay[];
  link: MarketLink;
  price: number;
  close: string;
  decide: string;
  question: string;
  event?: MarketEvent;
};

function legDates(options: ConditionOption[]) {
  const closes = options.map(option => option.close).sort();
  const decisions = options.map(option => option.decide).sort();
  return { close: closes[0] ?? "", decide: decisions.at(-1) ?? "" };
}

export function CreateForm({ action, csrf, request, creator, players, draft, marketOptions, initialCondition, unavailable, draftLegs,
  initialParlay, events, initialEventId, parlayRules, previewArt }: {
  action: string; csrf: string; request: string; creator: PlayerDisplay; players: PlayerDisplay[];
  draft?: CreateDraft; marketOptions: CreateMarketOption[]; initialCondition: string; unavailable?: string;
  draftLegs?: LegSelection[]; initialParlay: boolean; events: Pick<EventRecord, "id" | "name" | "kind" | "description">[];
  initialEventId: string; parlayRules: string; previewArt: string;
}) {
  const initial = draft?.values ?? blank;
  const [values, setValues] = useState(initial);
  const [conditionPair, setConditionPair] = useState(initialCondition);
  const [eventId, setEventId] = useState(initialEventId);
  const [parlay, setParlay] = useState(initialParlay);
  const [legs, setLegs] = useState(draftLegs ?? []);
  const [questionEdited, setQuestionEdited] = useState(Boolean(draft?.values.question && !draft.generatedQuestion));
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    const reset = () => setChecking(false);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  const chosenEvent = events.find(event => event.id === eventId);
  const eventGroups = ([["league", "Leagues"], ["event", "Events"]] as const)
    .map(([kind, label]) => ({ label, entries: events.filter(event => event.kind === kind) }));
  const conditionOptions: ConditionOption[] = marketOptions.flatMap(({ id, question, event, excludedPlayers, close, decide, choices }) =>
    choices.map(({ value, outcome, price }) => ({ value, label: `${outcome} · ${question}`, question, event, excludedPlayers, close, decide,
      price, link: { marketId: id, outcome } })));
  const multiple = !parlay && values.marketKind === "choice";
  const labels = multiple ? values.choices.split(/\r?\n/).map(label => label.trim()).filter(Boolean).slice(0, 10) : ["YES", "NO"];
  const excluded = players.filter(player => values.excludedIds.includes(player.id));
  const selectedCondition = parlay ? undefined : conditionOptions.find(option => option.value === conditionPair);
  const selectedLegs = legs.flatMap(leg => conditionOptions.find(option => option.value === leg.value) ?? []);
  const parlayReady = selectedLegs.length >= 2 && selectedLegs.length === legs.length;
  const openingPrice = parlay && parlayReady
    ? priceBasisPoints(parlayOpeningGap(selectedLegs.map(option => option.price), DEFAULT_MARKET_LIQUIDITY), DEFAULT_MARKET_LIQUIDITY)
    : undefined;
  const dates = legDates(selectedLegs);
  const criteria = parlay ? parlayRules : values.criteria;
  function changeLegs(next: LegSelection[]) {
    setLegs(next);
    const picked = next.flatMap(leg => conditionOptions.find(option => option.value === leg.value) ?? []);
    const defaults = legDates(picked);
    const question = picked.length ? `Will these outcomes all hit? ${picked.map(option =>
      option.label.slice(0, Math.floor(214 / picked.length))).join(" / ")}` : "";
    setValues(current => ({
      ...current,
      question: questionEdited ? current.question : question,
      close: !current.close || current.close === dates.close || (defaults.close && current.close > defaults.close) ? defaults.close : current.close,
      decide: !current.decide || current.decide === dates.decide || (defaults.decide && current.decide < defaults.decide) ? defaults.decide : current.decide,
    }));
  }
  function pickLeg(market: CreateMarketOption, value: string) {
    const index = legs.findIndex(leg => market.choices.some(choice => choice.value === leg.value));
    if (index === -1) changeLegs([...legs, { value }]);
    else if (legs[index].value === value) changeLegs(legs.filter(leg => leg.value !== value));
    else changeLegs(legs.map((leg, slot) => slot === index ? { value } : leg));
  }
  const pickedExclusions = values.creatorWontBet ? [creator, ...excluded] : excluded;
  const previewExcluded = Array.from(new Map(
    [...pickedExclusions, ...(selectedCondition?.excludedPlayers ?? []),
      ...(parlay ? selectedLegs.flatMap(option => option.excludedPlayers) : [])].map(player => [player.id, player]),
  ).values());

  function changeExclusion(playerId: string, checked: boolean) {
    setValues(current => ({
      ...current,
      excludedIds: checked ? [...current.excludedIds, playerId] : current.excludedIds.filter(id => id !== playerId),
    }));
  }

  return <div className="grid items-start gap-4 min-[691px]:grid-cols-[minmax(0,1.4fr)_minmax(244px,1fr)] wide:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] wide:gap-x-5">
    <div className="col-span-full">
      <a href={chosenEvent ? eventPath(chosenEvent.id) : "/"}
        className="inline-flex min-h-11 min-w-11 items-center gap-2 text-sm font-extrabold text-text-2 no-underline hover:text-text">
        <span className="rotate-90"><Icon name="chevronDown" /></span>{chosenEvent?.name ?? "Markets"}
      </a>
      <h1 className="h1">Create a market</h1>
    </div>
    <form className={card} method="post" action={action}
      onSubmit={event => {
        if (checking || (parlay && !parlayReady)) event.preventDefault();
        else flushSync(() => setChecking(true));
      }}>
      <input type="hidden" name="csrf" value={csrf} />
      <input type="hidden" name="request" value={request} />
      {draft?.notice && <p className="mx-4 mt-4 rounded-[10px] bg-no-tint px-3 py-2.5 font-bold text-no" role="alert">{draft.notice}</p>}
      <section className={section} aria-labelledby="create-details">
        <h2 id="create-details" className={heading}>Market details</h2>
        <label className={field}>Event or league
          <span className="relative">
            <span className="pointer-events-none absolute inset-y-0 left-3 grid place-items-center text-hype [&_svg]:size-4">
              <CreateEventIcon event={chosenEvent} />
            </span>
            <select name="eventId" className={`${control} pl-9`} value={eventId}
              aria-describedby={chosenEvent?.description ? "create-event-description" : undefined}
              onChange={event => setEventId(event.currentTarget.value)}>
              <option value="">No event</option>
              {eventGroups.filter(group => group.entries.length > 0).map(({ label, entries }) => <optgroup key={label} label={label}>
                {entries.map(event => <option key={event.id} value={event.id}>{event.name}</option>)}
              </optgroup>)}
            </select>
          </span>
        </label>
        {chosenEvent?.description && <p id="create-event-description" className="-mt-1 text-[13px]/snug text-text-2 wrap-anywhere">{chosenEvent.description}</p>}
        <label className={field}>Question
          <input name="question" className={control} maxLength={250} required value={values.question}
            onChange={event => {
              const question = event.target.value;
              setQuestionEdited(true);
              setValues(current => ({ ...current, question }));
            }} />
        </label>
        {parlay ? <>
          <input type="hidden" name="criteria" value={parlayRules} />
          <input type="hidden" name="marketKind" value="binary" />
          <input type="hidden" name="choices" value="" />
        </> : <>
          <label className={field}>Resolution criteria
            <textarea name="criteria" className={control} rows={2} maxLength={500} required value={criteria}
              onChange={event => {
                const criteria = event.target.value;
                setValues(current => ({ ...current, criteria }));
              }} />
          </label>
          <label className={field}>Market type
            <select name="marketKind" className={control} value={values.marketKind}
              onChange={event => {
                const marketKind = event.currentTarget.value;
                setValues(current => ({ ...current, marketKind }));
              }}>
              <option value="binary">YES / NO</option><option value="choice">Multiple choice</option>
            </select>
          </label>
          <label className={multiple ? field : "hidden"}>Choices
            <textarea name="choices" className={control} rows={4} maxLength={1000} aria-describedby="choice-help"
              value={values.choices}
              onChange={event => {
                const choices = event.currentTarget.value;
                setValues(current => ({ ...current, choices }));
              }} />
            <span id="choice-help" className="text-xs font-medium">2 to 10 choices, one per line.</span>
          </label>
        </>}
      </section>
      <section className={`${section} border-t border-line`} aria-labelledby="create-rules">
        <h2 id="create-rules" className={heading}>Betting rules</h2>
        <label className={segment}><input type="checkbox" className="size-4 accent-hype" checked={parlay}
          onChange={event => {
            const enabled = event.target.checked;
            setParlay(enabled);
            if (enabled && selectedLegs.length) changeLegs(legs);
            if (!enabled && values.criteria === parlayRules) setValues(current => ({ ...current, criteria: "" }));
          }} />Parlay<span className="ml-auto text-xs font-medium text-text-2">Pick 2 to 4 legs</span></label>
        {parlay ? <>
          <input type="hidden" name="legs" value={JSON.stringify(selectedLegs.map(option => option.link))} />
          {!questionEdited && <input type="hidden" name="generatedQuestion" value="on" />}
          <ParlayPicker event={chosenEvent} markets={marketOptions} legs={legs} onPick={pickLeg}
            onRemove={value => changeLegs(legs.filter(leg => leg.value !== value))} />
          <details className={detailsBox}>
            <summary className={summary}>Resolution criteria<Icon name="chevronDown" /></summary>
            <p className="border-t border-line px-3 py-2 text-sm text-text-2">{parlayRules}</p>
          </details>
        </> : <label className={field}>Only if
          <select name="conditionPair" className={control} required value={conditionPair}
            onChange={event => setConditionPair(event.currentTarget.value)}>
            {unavailable !== undefined && <option value="" disabled>Unavailable{unavailable && ` · ${unavailable}`}</option>}
            <option value="none">No condition</option>
            {conditionOptions.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
          {unavailable !== undefined && <span className="text-xs font-medium text-no">Replace or clear the unavailable condition.</span>}
        </label>}
        <div className="grid grid-cols-2 gap-2 wide:gap-3">
          <div className={field}>
            <label htmlFor="create-close">Betting closes (ET)</label>
            <input
              id="create-close"
              name="close"
              className={`${control} max-[480px]:px-1.5 max-[480px]:text-xs`}
              type="datetime-local"
              required
              value={values.close}
              onChange={event => {
                const close = event.target.value;
                setValues(current => ({ ...current, close }));
              }}
              max={parlay ? dates.close || undefined : undefined}
              aria-describedby="create-close-help"
            />
            <span id="create-close-help" className="text-xs font-medium">
              {parlay && dates.close ? `No later than your earliest leg's close: ${previewTime(dates.close)}.`
                : "Close betting when the event happens, not after."}
            </span>
          </div>
          <label className={`${field} self-start`}>Decided by (ET)
            <input name="decide" className={`${control} max-[480px]:px-1.5 max-[480px]:text-xs`} type="datetime-local" required value={values.decide}
              onChange={event => {
                const decide = event.target.value;
                setValues(current => ({ ...current, decide }));
              }}
              min={parlay ? dates.decide || undefined : undefined} />
          </label>
        </div>
        <label className={segment}>
          <input type="checkbox" className="size-4 accent-hype" name="creatorWontBet" checked={Boolean(values.creatorWontBet)}
            onChange={event => {
              const creatorWontBet = event.currentTarget.checked;
              setValues(current => ({ ...current, creatorWontBet }));
            }} />I won't bet on this market
        </label>
        <details className={detailsBox}>
          <summary className={summary}>Who can’t bet{excluded.length > 0 && ` · ${excluded.length} selected`}<Icon name="chevronDown" /></summary>
          <div className="grid max-h-44 overflow-auto border-t border-line px-3 py-1">
            {players.length === 0 && <p className="py-2">No other players</p>}
            {players.map(player => <label key={player.id} className="flex min-h-11 cursor-pointer items-center gap-2">
              <input type="checkbox" name={`exclude-${player.id}`} checked={values.excludedIds.includes(player.id)}
                onChange={event => changeExclusion(player.id, event.currentTarget.checked)} /><Player player={player} nameOnly noLink />
            </label>)}
          </div>
        </details>
      </section>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-2 px-4 py-3 wide:px-5">
        <p className="text-sm text-text-2">Posts to <b>#monyo-markets</b></p>
        <button className="btn btn-slack min-h-11 cursor-pointer border-0 disabled:cursor-default disabled:opacity-60"
          disabled={checking || (parlay && !parlayReady)}>
          {checking ? "Checking..." : "Create market"}
        </button>
        <span className="sr-only" role="status">{checking && "Checking..."}</span>
      </div>
    </form>

    <aside className="min-w-0 wide:sticky wide:top-[116px]" aria-labelledby="create-preview">
      <h2 id="create-preview" className={`${heading} mb-2`}>Market preview</h2>
      <div className={card}>
        <div className="market-sleeve event-parlay-sleeve min-h-36 grid-cols-[minmax(0,1fr)_68px]! gap-1! rounded-none! px-5! py-4!">
          <div className="self-end">
            {parlay && <span className="inline-flex items-center gap-1 rounded-full bg-[#dfe7ff] px-2 py-1 text-[10px] font-black tracking-widest text-[#242f69] uppercase [&_.i]:size-3">
              <Icon name="parlay" />Parlay
            </span>}
            <p className="mt-2 text-[31px]/none font-black tracking-[-.04em] italic wrap-anywhere">{values.question.trim() || "Your question"}</p>
          </div>
          <svg className="market-art max-w-[76px] self-start justify-self-end" viewBox="0 0 100 100" aria-hidden="true" focusable="false"
            dangerouslySetInnerHTML={{ __html: previewArt }} />
        </div>
        <div className="grid gap-3 px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-text-2">
            <p>Created by <b><Player player={creator} nameOnly linkClassName={previewPlayerLink} /></b></p>
            {chosenEvent && <CreateEventChip event={chosenEvent} />}
          </div>
          {!parlay && <div className="flex flex-wrap gap-2">
            {labels.map((label, index) => <span key={index} className={`rounded-[8px] px-3 py-1.5 font-bold wrap-anywhere ${multiple ? "bg-hype/10 text-hype" :
              index === 0 ? "bg-yes-tint text-yes" : "bg-no-tint text-no"}`}>{label}</span>)}
          </div>}
          {openingPrice !== undefined && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3" role="status">
            <span className="text-[11px] font-extrabold tracking-widest text-text-2 uppercase">Opening odds</span>
            <strong className="font-mono text-xl text-yes">≈ {Math.round(openingPrice / 100)}% YES</strong>
            <span className="w-full text-xs text-text-2">Pays up to {(10_000 / openingPrice).toFixed(2)}x</span>
          </div>}
          {parlay && selectedLegs.length > 0 && <div className="border-t border-line pt-3">
            <p className="text-[11px] font-extrabold tracking-widest text-text-2 uppercase">Selected legs</p>
            <ul className="m-0 mt-2 grid list-none gap-2 p-0">{selectedLegs.map(option => <li key={option.value} className="flex items-start gap-3 text-sm font-bold">
              <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${option.link.outcome === "NO" ? "bg-no-tint text-no" : "bg-yes-tint text-yes"}`}>{option.link.outcome}</span>
              <div className="grid min-w-0 justify-items-start gap-1 wrap-anywhere">
                {option.question}
                {option.event && option.event.id !== eventId && <CreateEventChip event={option.event} />}
              </div>
            </li>)}</ul>
          </div>}
          {criteria && <p className="text-sm whitespace-pre-wrap text-text-2 wrap-anywhere">
            {parlay ? "Resolves YES when every leg resolves as picked." : criteria}
          </p>}
          {(!parlay || previewExcluded.length > 0) && <dl className="grid gap-2 border-t border-line pt-3 text-sm">
            {selectedCondition && <div><dt className="font-bold">Only if</dt><dd className="m-0 text-text-2">{selectedCondition.label}</dd></div>}
            {!parlay && <>
              <div><dt className="font-bold">Betting closes</dt><dd className="m-0 text-text-2">{previewTime(values.close)}</dd></div>
              <div><dt className="font-bold">Decided by</dt><dd className="m-0 text-text-2">{previewTime(values.decide)}</dd></div>
            </>}
            <div><dt className="font-bold">Can’t bet</dt><dd className="m-0 text-text-2">{previewExcluded.length ? previewExcluded.map((player, index) =>
              <Fragment key={player.id}>{index > 0 && ", "}<Player player={player} nameOnly linkClassName={previewPlayerLink} /></Fragment>) : "No one"}</dd></div>
          </dl>}
        </div>
      </div>
    </aside>
  </div>;
}
