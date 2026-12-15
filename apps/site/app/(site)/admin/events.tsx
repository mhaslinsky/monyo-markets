import { DEFAULT_SCORE_DAYS, EVENT_DESCRIPTION_LIMIT, EVENT_NAME_LIMIT, getEntry, isEventEnded, leagueDeadline } from "@monyo-markets/contract";
import type { EventRecord, Market } from "@monyo-markets/contract";
import { easternDateTime, EVENT_ADMIN_SUBMIT_PATH, PLAYER_EVENT_SUBMIT_PATH } from "@monyo-markets/site-server";
import { Icon } from "../../site-icons.tsx";

const card = "min-w-0 overflow-hidden rounded-xl border border-line bg-surface";
const heading = "m-0 text-lg font-extrabold";
const label = "grid min-w-0 gap-1 text-sm font-bold text-text-2";
const field = "min-h-11 w-full min-w-0 rounded-lg border border-line-2 bg-surface-2 px-3 py-2 font-[inherit] text-text focus-visible:outline-2 focus-visible:outline-hype";
const link = "inline-flex min-h-11 items-center font-bold text-hype underline-offset-4 hover:underline";
const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short",
});
const month = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short" });
const day = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", day: "2-digit" });

function KindText({ before }: { before: string }) {
  return <>
    <span className="group-has-[#event-kind-league:checked]/editor:hidden">{before}event</span>
    <span className="hidden group-has-[#event-kind-league:checked]/editor:inline">{before}league</span>
  </>;
}

export function EventEditor({ event, kind, csrf, requestId, markets, events, now, cancel }: {
  event?: EventRecord; kind: EventRecord["kind"]; csrf: string; requestId: string;
  markets: Market[]; events: Record<string, EventRecord>; now: number; cancel?: string;
}) {
  // A cancel target means the player form: plain events only, no market moves.
  const player = cancel !== undefined;
  const final = event?.kind === "league" && (Boolean(event.snapshot) || now >= leagueDeadline(event));
  const started = event !== undefined && (final || now >= Date.parse(event.startsAt));
  const leagueStarted = event?.kind === "league" && started;
  const ordered = event?.kind === "event" ? markets.toSorted((left, right) =>
    Number(right.eventId === event.id) - Number(left.eventId === event.id) || left.question.localeCompare(right.question)) : [];
  return <form id="event-editor" method="post" action={player ? PLAYER_EVENT_SUBMIT_PATH : EVENT_ADMIN_SUBMIT_PATH}
    className={`group/editor ${card} scroll-mt-24`}>
    <input type="hidden" name="csrf" value={csrf} />
    <input type="hidden" name="request" value={requestId} />
    {event && <>
      <input type="hidden" name="eventId" value={event.id} />
      <input type="hidden" name="updatedAt" value={event.updatedAt} />
      {started && !player && <input type="hidden" name="kind" value={event.kind} />}
    </>}
    {player && <input type="hidden" name="kind" value="event" />}
    <h2 className={`${heading} border-b border-line px-4 py-3 wide:px-5`}><KindText before={event ? "Edit " : "Create "} /></h2>
    <div className="grid gap-3 p-4 wide:px-5">
      {!player && <fieldset disabled={started} className="m-0 min-w-0 border-0 p-0">
        <legend className="mb-1 text-sm font-bold text-text-2">Kind</legend>
        <div className="grid grid-cols-2 gap-2">
          {(["event", "league"] as const).map(option => <label key={option}
            className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-line-2 px-2 py-2 focus-within:outline-2 wide:px-3 ${option === "league"
              ? "has-[:checked]:border-c10 has-[:checked]:bg-c10/10"
              : "has-[:checked]:border-hype has-[:checked]:bg-hype/10"}`}>
            <input id={`event-kind-${option}`} type="radio" name="kind" value={option} defaultChecked={kind === option} required />
            <span className="hidden min-[390px]:inline"><Icon name={option === "league" ? "results" : "calendar"} /></span>
            <span className="grid text-sm"><strong>{option === "league" ? "League" : "Event"}</strong>
              <small className="text-text-2">{option === "league" ? "Runs a quarter or season" : "One-off, like a party"}</small>
            </span>
          </label>)}
        </div>
      </fieldset>}
      <label className={label}>Name
        <input name="name" className={field} defaultValue={event?.name} maxLength={EVENT_NAME_LIMIT * 2} pattern={`.{1,${EVENT_NAME_LIMIT}}`} required />
      </label>
      <label className={label}>Description
        <textarea name="description" className={field} rows={3} defaultValue={event?.description}
          maxLength={EVENT_DESCRIPTION_LIMIT * 2} placeholder="What bets are fair game?" aria-describedby="event-description-limit" />
        <small id="event-description-limit" className="font-normal">Up to {EVENT_DESCRIPTION_LIMIT} characters</small>
      </label>
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <label className={label}>Starts (ET)
          <input type="datetime-local" name="startsAt" className={`${field} text-sm max-wide:px-2`}
            defaultValue={event && easternDateTime(Date.parse(event.startsAt))} readOnly={leagueStarted} required />
        </label>
        <label className={label}>Ends (ET)
          <input type="datetime-local" name="endsAt" className={`${field} text-sm max-wide:px-2`}
            defaultValue={event && easternDateTime(Date.parse(event.endsAt))} readOnly={final}
            min={leagueStarted ? easternDateTime(Date.parse(event.endsAt)) : undefined} required />
        </label>
      </div>
      {!player && <label className={`${label} hidden group-has-[#event-kind-league:checked]/editor:grid`}>Days to settle
        <input type="number" name="scoreDays" className={field} min={14} max={28} step={1}
          defaultValue={event?.scoreDays} placeholder={String(DEFAULT_SCORE_DAYS)} readOnly={final} />
      </label>}
    </div>
    {!player && event?.kind === "event" && <fieldset className="m-0 min-w-0 border-0 p-0 px-4 pb-4 wide:px-5 group-has-[#event-kind-league:checked]/editor:hidden">
      <legend className="mb-1 text-sm font-bold text-text-2">Move markets into or out of this event</legend>
      {ordered.length ? <div className="max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line">
        {ordered.map(market => {
          const member = market.eventId === event.id;
          return <label key={market.id} className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm has-[:checked]:bg-surface-2">
            {member && <input type="hidden" name={`member-${market.id}`} value="on" />}
            <input type="checkbox" name={`market-${market.id}`} value={market.eventId ?? "none"} defaultChecked={member} />
            <span className="min-w-0 wrap-anywhere">{market.question}
              {!member && market.eventId && <small className="block text-text-2">{getEntry(events, market.eventId)?.name}</small>}
            </span>
          </label>;
        })}
      </div> : <p className="m-0 text-sm text-text-2">No markets yet.</p>}
    </fieldset>}
    <div className="flex justify-end gap-4 border-t border-line px-4 py-3 wide:px-5">
      <a className={link} href={cancel ?? "/admin?tab=events"}>Cancel</a>
      <button className="btn btn-slack min-h-11 cursor-pointer border-0"><KindText before={event ? "Save " : "Create "} /></button>
    </div>
  </form>;
}

export function AdminEvents({ events, markets, now, csrf, requestId, edit, create }: {
  events: Record<string, EventRecord>; markets: Market[]; now: number; csrf?: string; requestId?: string;
  edit?: string; create?: string;
}) {
  const ordered = Object.values(events).toSorted((left, right) => right.startsAt.localeCompare(left.startsAt));
  const selected = edit ? getEntry(events, edit) : undefined;
  const creating = create === "event" || create === "league";
  const counts = new Map<string, number>();
  for (const { eventId } of markets) {
    if (eventId) counts.set(eventId, (counts.get(eventId) ?? 0) + 1);
  }
  return <div className="grid min-w-0 items-start gap-4 wide:grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)]">
    <section className={card}>
      <div className="flex min-h-12 items-center justify-between gap-2 px-4">
        <h2 className={heading}>Events</h2>
        {csrf && <a className={link} href="/admin?tab=events&new=event#event-editor">+ New event</a>}
      </div>
      {ordered.length ? <ul className="m-0 list-none p-0">
        {ordered.map(event => {
          const start = new Date(event.startsAt);
          const end = new Date(event.endsAt);
          const count = counts.get(event.id) ?? 0;
          const details = <>
            <span aria-hidden="true" className={`grid w-10 shrink-0 justify-items-center rounded-lg border border-line py-1 text-xs font-bold uppercase ${event.kind === "league" ? "bg-c10/10 text-c10" : "bg-surface-2 text-text-2"}`}>
              {month.format(start)}<span className="text-base leading-none">{day.format(start)}</span>
            </span>
            <span className="grid min-w-0 flex-1 gap-0.5 wrap-anywhere">
              <strong>{event.name}</strong>
              <span className="text-xs text-text-2"><span className="capitalize">{event.kind}</span>
                {event.kind === "event" && ` · ${count} ${count === 1 ? "market" : "markets"}`}
                {` · ${isEventEnded(event, now) ? "Ended" : now < start.getTime() ? "Upcoming" : "Active"}`}</span>
              <span className="text-xs text-text-2">
                <time dateTime={event.startsAt}>{eastern.format(start)} ET</time>{" to "}
                <time dateTime={event.endsAt}>{eastern.format(end)} ET</time>
              </span>
            </span>
            {csrf && <span aria-hidden="true" className="text-lg text-text-2">›</span>}
          </>;
          const row = "flex min-h-11 items-center gap-3 px-4 py-3";
          return <li key={event.id} className="border-t border-line">
            {csrf ? <a className={`${row} no-underline hover:bg-surface-2 aria-[current=true]:bg-hype/10`}
              href={`/admin?tab=events&edit=${event.id}#event-editor`} aria-current={selected?.id === event.id ? true : undefined}>{details}</a>
              : <div className={row}>{details}</div>}
          </li>;
        })}
      </ul> : <p className="m-0 px-4 pb-4 text-sm text-text-2">No events or leagues yet.</p>}
    </section>
    {csrf && requestId && (selected || creating) && <EventEditor event={selected} kind={selected?.kind ?? (create === "league" ? "league" : "event")}
      csrf={csrf} requestId={requestId} markets={markets} events={events} now={now} />}
  </div>;
}
