"use client";

import type { PlayerDisplay } from "@monyo-markets/contract";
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
};

export function CreateForm({ action, csrf, request, creator, players, draft, conditionOptions, initialCondition, unavailable }: {
  action: string; csrf: string; request: string; creator: PlayerDisplay; players: PlayerDisplay[];
  draft?: CreateDraft; conditionOptions: ConditionOption[]; initialCondition: string; unavailable?: string;
}) {
  const initial = draft?.values ?? blank;
  const [values, setValues] = useState(initial);
  const [conditionPair, setConditionPair] = useState(initialCondition);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    const reset = () => setChecking(false);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  const multiple = values.marketKind === "choice";
  const labels = multiple ? values.choices.split(/\r?\n/).map(label => label.trim()).filter(Boolean).slice(0, 10) : ["YES", "NO"];
  const excluded = players.filter(player => values.excludedIds.includes(player.id));
  const selectedCondition = conditionOptions.find(option => option.value === conditionPair);
  const pickedExclusions = values.creatorWontBet ? [creator, ...excluded] : excluded;
  const previewExcluded = Array.from(new Map(
    [...pickedExclusions, ...(selectedCondition?.excludedPlayers ?? [])].map(player => [player.id, player]),
  ).values());

  return <div className="grid items-start gap-4 wide:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] wide:gap-5">
    <form className={`${card} group`} method="post" action={action}
      onSubmit={event => {
        if (checking) event.preventDefault();
        else flushSync(() => setChecking(true));
      }}
      onInput={event => {
        const fields = new FormData(event.currentTarget);
        const read = (name: string) => String(fields.get(name) ?? "");
        setValues({
          question: read("question"), criteria: read("criteria"), choices: read("choices"),
          marketKind: read("marketKind"), close: read("close"), decide: read("decide"),
          creatorWontBet: fields.has("creatorWontBet"),
          excludedIds: players.filter(player => fields.has(`exclude-${player.id}`)).map(player => player.id),
        });
      }}>
      <input type="hidden" name="csrf" value={csrf} />
      <input type="hidden" name="request" value={request} />
      {draft?.notice && <p className="mx-4 mt-4 rounded-[10px] bg-no-tint px-3 py-2.5 font-bold text-no" role="alert">{draft.notice}</p>}
      <section className={section} aria-labelledby="create-details">
        <h2 id="create-details" className={heading}>Market details</h2>
        <label className={field}>Question
          <input name="question" className={control} maxLength={250} required defaultValue={initial.question} />
        </label>
        <label className={field}>Resolution criteria
          <textarea name="criteria" className={control} rows={2} maxLength={500} required defaultValue={initial.criteria} />
        </label>
        <fieldset className="m-0 grid min-w-0 grid-cols-2 gap-2 border-0 p-0">
          <legend className="mb-1.5 text-sm font-bold text-text-2">Market type</legend>
          <label className={segment}><input type="radio" name="marketKind" value="binary" defaultChecked={initial.marketKind === "binary"} />YES / NO</label>
          <label className={segment}><input id="create-choice" type="radio" name="marketKind" value="choice" defaultChecked={initial.marketKind === "choice"} />Multiple choice</label>
        </fieldset>
        <label className={`${field} hidden group-has-[#create-choice:checked]:grid`}>Choices
          <textarea name="choices" className={control} rows={4} maxLength={1000} aria-describedby="choice-help" defaultValue={initial.choices} />
          <span id="choice-help" className="text-xs font-medium">2 to 10 choices, one per line.</span>
        </label>
      </section>
      <section className={`${section} border-t border-line`} aria-labelledby="create-rules">
        <h2 id="create-rules" className={heading}>Betting rules</h2>
        <label className={field}>Only if
          <select name="conditionPair" className={control} required defaultValue={initialCondition}
            onChange={event => setConditionPair(event.currentTarget.value)}>
            {unavailable !== undefined && <option value="" disabled>Unavailable{unavailable && ` · ${unavailable}`}</option>}
            <option value="none">No condition</option>
            {conditionOptions.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
          {unavailable !== undefined && <span className="text-xs font-medium text-no">Replace or clear the unavailable condition.</span>}
        </label>
        <div className="grid gap-3 min-[620px]:grid-cols-2">
          <div className={field}>
            <label htmlFor="create-close">Betting closes (ET)</label>
            <input
              id="create-close"
              name="close"
              className={control}
              type="datetime-local"
              required
              defaultValue={initial.close}
              aria-describedby="create-close-help"
            />
            <span id="create-close-help" className="text-xs font-medium">
              Close betting when the event happens, not after.
            </span>
          </div>
          <label className={`${field} self-start`}>Decided by (ET)
            <input name="decide" className={control} type="datetime-local" required defaultValue={initial.decide} />
          </label>
        </div>
        <label className={segment}>
          <input type="checkbox" name="creatorWontBet" defaultChecked={initial.creatorWontBet} />I won't bet on this market
        </label>
        <div className={field}>
          <span>Who can’t bet</span>
          <details className="rounded-[10px] border border-line-2 bg-surface-2">
            <summary className="cursor-pointer px-3 py-2.5">{excluded.length ? `${excluded.length} selected` : "Select people"}</summary>
            <div className="grid max-h-44 overflow-auto border-t border-line px-3 py-1">
              {players.length === 0 && <p className="py-2">No other players</p>}
              {players.map(player => <label key={player.id} className="flex min-h-9 cursor-pointer items-center gap-2">
                <input type="checkbox" name={`exclude-${player.id}`} defaultChecked={initial.excludedIds.includes(player.id)} /><Player player={player} nameOnly noLink />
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
          {values.criteria && <p className="text-sm whitespace-pre-wrap wrap-anywhere">{values.criteria}</p>}
          <dl className="grid gap-2 border-t border-line pt-3 text-sm">
            {selectedCondition && <div><dt className="font-bold">Only if</dt><dd className="m-0 text-text-2">{selectedCondition.label}</dd></div>}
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
