"use client";

import type { MarketLink, PlayerDisplay } from "@monyo-markets/contract";
import { DEFAULT_MARKET_LIQUIDITY, parlayOpeningGap, priceBasisPoints } from "@monyo-markets/contract/pricing";
import type { CreateDraft } from "@monyo-markets/site-server";
import { Player } from "../player.tsx";
import { Fragment, useEffect, useState } from "react";
import { flushSync } from "react-dom";

const blank: CreateDraft["values"] = { question: "", criteria: "", marketKind: "binary", choices: "", close: "", decide: "", excludedIds: [] };
const card = "min-w-0 overflow-hidden rounded-[17px] border border-line bg-surface shadow-card";
const section = "grid gap-3 px-4 py-4 wide:px-5";
const heading = "text-[18px] font-black tracking-[-.01em] uppercase italic text-text";
const field = "grid min-w-0 gap-1.5 text-sm font-bold text-text-2";
const control = "min-h-11 w-full min-w-0 rounded-[10px] border border-line-2 bg-surface-2 px-3 py-2 [font-family:inherit] font-medium text-text focus-visible:outline-2 focus-visible:outline-hype";
const segment = "flex min-h-12 cursor-pointer items-center gap-2 rounded-[10px] border border-line-2 px-3 py-2 font-bold has-[:checked]:border-hype has-[:checked]:bg-hype/10";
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
};
type LegSelection = { value: string; unavailable?: string };
const emptyLegs: LegSelection[] = [{ value: "" }, { value: "" }];

function legDates(options: ConditionOption[]) {
  const closes = options.map(option => option.close).sort();
  const decisions = options.map(option => option.decide).sort();
  return { close: closes[0] ?? "", decide: decisions.at(-1) ?? "" };
}

export function CreateForm({ action, csrf, request, creator, players, draft, conditionOptions, initialCondition, unavailable, draftLegs, parlayRules }: {
  action: string; csrf: string; request: string; creator: PlayerDisplay; players: PlayerDisplay[];
  draft?: CreateDraft; conditionOptions: ConditionOption[]; initialCondition: string; unavailable?: string;
  draftLegs?: LegSelection[]; parlayRules: string;
}) {
  const initial = draft?.values ?? blank;
  const [values, setValues] = useState(initial);
  const [conditionPair, setConditionPair] = useState(initialCondition);
  const [parlay, setParlay] = useState(Boolean(draftLegs));
  const [legs, setLegs] = useState(draftLegs ?? emptyLegs);
  const [questionEdited, setQuestionEdited] = useState(Boolean(draft?.values.question && !draft.generatedQuestion));
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    const reset = () => setChecking(false);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  const multiple = !parlay && values.marketKind === "choice";
  const labels = multiple ? values.choices.split(/\r?\n/).map(label => label.trim()).filter(Boolean).slice(0, 10) : ["YES", "NO"];
  const excluded = players.filter(player => values.excludedIds.includes(player.id));
  const selectedCondition = parlay ? undefined : conditionOptions.find(option => option.value === conditionPair);
  const selectedLegs = legs.flatMap(leg => conditionOptions.find(option => option.value === leg.value) ?? []);
  const openingPrice = parlay && selectedLegs.length === legs.length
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
  const pickedExclusions = values.creatorWontBet ? [creator, ...excluded] : excluded;
  const previewExcluded = Array.from(new Map(
    [...pickedExclusions, ...(selectedCondition?.excludedPlayers ?? []),
      ...(parlay ? selectedLegs.flatMap(option => option.excludedPlayers) : [])].map(player => [player.id, player]),
  ).values());

  function changeMarketKind(marketKind: CreateDraft["values"]["marketKind"]) {
    setValues(current => ({ ...current, marketKind }));
  }

  function changeExclusion(playerId: string, checked: boolean) {
    setValues(current => ({
      ...current,
      excludedIds: checked ? [...current.excludedIds, playerId] : current.excludedIds.filter(id => id !== playerId),
    }));
  }

  return <div className="grid items-start gap-4 wide:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] wide:gap-5">
    <form className={`${card} group`} method="post" action={action}
      onSubmit={event => {
        if (checking) event.preventDefault();
        else flushSync(() => setChecking(true));
      }}>
      <input type="hidden" name="csrf" value={csrf} />
      <input type="hidden" name="request" value={request} />
      {draft?.notice && <p className="mx-4 mt-4 rounded-[10px] bg-no-tint px-3 py-2.5 font-bold text-no" role="alert">{draft.notice}</p>}
      <section className={section} aria-labelledby="create-details">
        <h2 id="create-details" className={heading}>Market details</h2>
        <label className={field}>Question
          <input name="question" className={control} maxLength={250} required value={values.question}
            onChange={event => {
              const question = event.target.value;
              setQuestionEdited(true);
              setValues(current => ({ ...current, question }));
            }} />
        </label>
        <label className={field}>Resolution criteria
          <textarea name="criteria" className={control} rows={parlay ? 5 : 2} maxLength={500} required readOnly={parlay}
            value={criteria} onChange={event => {
              const criteria = event.target.value;
              setValues(current => ({ ...current, criteria }));
            }} />
        </label>
        {parlay ? <><input type="hidden" name="marketKind" value="binary" /><input type="hidden" name="choices" value="" /></> : <>
          <fieldset className="m-0 grid min-w-0 grid-cols-2 gap-2 border-0 p-0">
            <legend className="mb-1.5 text-sm font-bold text-text-2">Market type</legend>
            <label className={segment}><input type="radio" name="marketKind" value="binary"
              checked={values.marketKind === "binary"} onChange={() => changeMarketKind("binary")} />YES / NO</label>
            <label className={segment}><input id="create-choice" type="radio" name="marketKind" value="choice"
              checked={values.marketKind === "choice"} onChange={() => changeMarketKind("choice")} />Multiple choice</label>
          </fieldset>
          <label className={`${field} hidden group-has-[#create-choice:checked]:grid`}>Choices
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
        <label className={segment}><input type="checkbox" checked={parlay}
          onChange={event => {
            const enabled = event.target.checked;
            setParlay(enabled);
            if (enabled && selectedLegs.length) changeLegs(legs);
            if (!enabled && values.criteria === parlayRules) setValues(current => ({ ...current, criteria: "" }));
          }} />Parlay</label>
        {parlay ? <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
          <legend className="mb-1.5 text-sm font-bold text-text-2">Pick 2 to 4 legs</legend>
          <input type="hidden" name="legs" value={JSON.stringify(selectedLegs.map(option => option.link))} />
          {!questionEdited && <input type="hidden" name="generatedQuestion" value="on" />}
          {legs.map((leg, index) => <label key={index} className={field}>Leg {index + 1}
            <select className={control} required value={leg.value}
              onChange={event => changeLegs(legs.map((entry, slot) => slot === index ? { value: event.target.value } : entry))}>
              <option value="" disabled>{leg.unavailable ? `Unavailable · ${leg.unavailable}` : "Choose a market and outcome"}</option>
              {conditionOptions.filter(option => !selectedLegs.some(picked =>
                picked.value !== leg.value && picked.link.marketId === option.link.marketId))
                .map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>)}
          <div className="flex flex-wrap gap-2">
            {legs.length < 4 && <button type="button" className="btn btn-ghost" onClick={() => changeLegs([...legs, { value: "" }])}>Add leg</button>}
            {legs.length > 2 && <button type="button" className="btn btn-ghost" onClick={() => changeLegs(legs.slice(0, -1))}>Remove last leg</button>}
          </div>
        </fieldset> : <label className={field}>Only if
          <select name="conditionPair" className={control} required value={conditionPair}
            onChange={event => setConditionPair(event.currentTarget.value)}>
            {unavailable !== undefined && <option value="" disabled>Unavailable{unavailable && ` · ${unavailable}`}</option>}
            <option value="none">No condition</option>
            {conditionOptions.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
          {unavailable !== undefined && <span className="text-xs font-medium text-no">Replace or clear the unavailable condition.</span>}
        </label>}
        <div className="grid gap-3 min-[620px]:grid-cols-2">
          <div className={field}>
            <label htmlFor="create-close">Betting closes (ET)</label>
            <input
              id="create-close"
              name="close"
              className={control}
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
            <input name="decide" className={control} type="datetime-local" required value={values.decide}
              onChange={event => {
                const decide = event.target.value;
                setValues(current => ({ ...current, decide }));
              }}
              min={parlay ? dates.decide || undefined : undefined} />
          </label>
        </div>
        <label className={segment}>
          <input type="checkbox" name="creatorWontBet" checked={Boolean(values.creatorWontBet)}
            onChange={event => {
              const creatorWontBet = event.currentTarget.checked;
              setValues(current => ({ ...current, creatorWontBet }));
            }} />I won't bet on this market
        </label>
        <div className={field}>
          <span>Who can’t bet</span>
          <details className="rounded-[10px] border border-line-2 bg-surface-2">
            <summary className="cursor-pointer px-3 py-2.5">{excluded.length ? `${excluded.length} selected` : "Select people"}</summary>
            <div className="grid max-h-44 overflow-auto border-t border-line px-3 py-1">
              {players.length === 0 && <p className="py-2">No other players</p>}
              {players.map(player => <label key={player.id} className="flex min-h-9 cursor-pointer items-center gap-2">
                <input type="checkbox" name={`exclude-${player.id}`} checked={values.excludedIds.includes(player.id)}
                  onChange={event => changeExclusion(player.id, event.currentTarget.checked)} /><Player player={player} nameOnly noLink />
              </label>)}
            </div>
          </details>
        </div>
      </section>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-2 px-4 py-3 wide:px-5">
        <p className="text-sm text-text-2">Posts to <b>#monyo-markets</b></p>
        <button className="btn btn-slack cursor-pointer border-0 disabled:cursor-wait" disabled={checking}>
          {checking ? "Checking..." : "Create market"}
        </button>
        <span className="sr-only" role="status">{checking && "Checking..."}</span>
      </div>
    </form>

    <aside className="min-w-0 wide:sticky wide:top-[116px]" aria-labelledby="create-preview">
      <h2 id="create-preview" className={`${heading} mb-2`}>Market preview</h2>
      <div className={card}>
        <div className="grid min-h-36 content-end gap-2 bg-promo-drop p-4 text-white">
          <span className="text-xs font-black tracking-widest uppercase">Monyo Markets</span>
          <p className="text-[22px]/tight font-black wrap-anywhere">{values.question.trim() || "Your question"}</p>
        </div>
        <div className="grid gap-3 p-4">
          <p className="text-sm text-text-2">Created by <b><Player player={creator} nameOnly /></b></p>
          <div className="flex flex-wrap gap-2">
            {labels.map((label, index) => <span key={index} className={`rounded-[8px] px-3 py-1.5 font-bold wrap-anywhere ${multiple ? "bg-hype/10 text-hype" :
              index === 0 ? "bg-yes-tint text-yes" : "bg-no-tint text-no"}`}>{label}</span>)}
          </div>
          {openingPrice !== undefined && <p className="text-sm font-bold text-text-2" role="status">
            {`Opens at about ${Math.round(openingPrice / 100)}% YES · pays up to ${(10_000 / openingPrice).toFixed(2)}x`}
          </p>}
          {criteria && <p className="text-sm whitespace-pre-wrap wrap-anywhere">{criteria}</p>}
          <dl className="grid gap-2 border-t border-line pt-3 text-sm">
            {selectedCondition && <div><dt className="font-bold">Only if</dt><dd className="m-0 text-text-2">{selectedCondition.label}</dd></div>}
            {parlay && selectedLegs.length > 0 && <div><dt className="font-bold">Parlay legs</dt><dd className="m-0 text-text-2">
              <ul className="m-0 list-disc pl-4">{selectedLegs.map(option => <li key={option.value}>{option.label}</li>)}</ul>
            </dd></div>}
            <div><dt className="font-bold">Betting closes</dt><dd className="m-0 text-text-2">{previewTime(values.close)}</dd></div>
            <div><dt className="font-bold">Decided by</dt><dd className="m-0 text-text-2">{previewTime(values.decide)}</dd></div>
            <div><dt className="font-bold">Can’t bet</dt><dd className="m-0 text-text-2">{previewExcluded.length ? previewExcluded.map((player, index) =>
              <Fragment key={player.id}>{index > 0 && ", "}<Player player={player} nameOnly /></Fragment>) : "No one"}</dd></div>
          </dl>
        </div>
      </div>
    </aside>
  </div>;
}
