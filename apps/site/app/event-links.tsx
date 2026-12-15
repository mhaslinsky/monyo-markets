import { eventPath, NEW_EVENT_PATH } from "@monyo-markets/contract";
import type { EventDirectory, EventRecord } from "@monyo-markets/contract";
import Link from "next/link.js";

export { eventPath };
export const eventsPopoverId = "events-directory";

const eastern = { timeZone: "America/New_York" } as const;
const shortDate = new Intl.DateTimeFormat("en-US", { ...eastern, month: "short", day: "numeric", year: "numeric" });
const month = new Intl.DateTimeFormat("en-US", { ...eastern, month: "short" });
const day = new Intl.DateTimeFormat("en-US", { ...eastern, day: "2-digit" });
const time = new Intl.DateTimeFormat("en-US", { ...eastern, hour: "numeric", minute: "2-digit" });

export function eventDateParts(date: string) {
  const instant = Date.parse(date);
  return { month: month.format(instant), day: day.format(instant) };
}

export function eventDate(date: string, withTime = false) {
  const instant = Date.parse(date);
  const dateText = shortDate.format(instant);
  return withTime ? `${dateText}, ${time.format(instant)} ET` : dateText;
}

export function eventDateRange(event: EventRecord) {
  return shortDate.formatRange(Date.parse(event.startsAt), Date.parse(event.endsAt)).replace(/\s*–\s*/, " to ");
}

export function EventIcon({ league = false }: { league?: boolean }) {
  return <svg className="size-[17px] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {league ? <path d="M8 21h8m-4-5v5M7 3h10v8a5 5 0 0 1-10 0V3ZM7 6H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4" />
      : <><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M7 3v4m10-4v4M3 10h18m-13 4h2m4 0h2" /></>}
  </svg>;
}

export function EventChip({ event, placement = "market" }: { event: EventRecord; placement?: "market" | "lobby" | "featured" }) {
  const league = event.kind === "league";
  if (placement === "market") return <Link href={eventPath(event.id)} className="mb-2 inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border border-line-2 bg-surface-2 px-3 text-xs font-extrabold text-text-2 no-underline wrap-anywhere hover:text-text wide:min-h-8">
    <span className={league ? "text-(--c10)" : ""}><EventIcon league={league} /></span>{event.name}
  </Link>;
  return <Link href={eventPath(event.id)} className={`event-chip group relative z-2 inline-flex min-h-11 min-w-11 max-w-full items-center
    justify-center font-extrabold no-underline wide:min-h-6 ${placement === "lobby" ? "ml-auto text-[11px] wide:ml-0 wide:text-xs" : "text-xs"}`}>
    <span className={`inline-flex min-w-0 items-center gap-1 rounded-md border px-[7px] py-1 leading-none wrap-anywhere
      group-hover:border-hype [&_svg]:size-[13px] ${placement === "featured"
      ? "border-white/40 bg-[#20153479] text-white" : "border-line-2 bg-surface-2 text-text-2 group-hover:text-text"}`}>
      <span className={league ? "text-c10" : undefined}><EventIcon league={league} /></span>{event.name}
    </span>
  </Link>;
}

const directoryGroups = [
  ["leagues", "Leagues", "No leagues."],
  ["current", "Current", "No events in progress."],
  ["upcoming", "Upcoming", "No upcoming events."],
  ["past", "Past", "No past events."],
] as const;

export function EventsDirectory({ groups, canCreate = false }: { groups: EventDirectory; canCreate?: boolean }) {
  return <aside id={eventsPopoverId} popover="auto" aria-labelledby="events-directory-title"
    className="events-directory fixed inset-0 m-auto max-h-[82dvh] w-[min(470px,calc(100%_-_32px))] overflow-auto rounded-2xl border border-line-2 bg-surface p-0 text-text shadow-2xl">
    <div className="sticky top-0 flex items-center justify-between border-b border-line bg-surface py-1.5 pr-3 pl-5">
      <h2 id="events-directory-title" className="text-lg font-extrabold">Events</h2>
      {canCreate && <a href={NEW_EVENT_PATH} className="ml-auto inline-flex min-h-11 items-center px-2 text-sm font-bold text-hype no-underline hover:underline">+ New event</a>}
      <button type="button" popoverTarget={eventsPopoverId} popoverTargetAction="hide" aria-label="Close events"
        className="grid size-11 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-xl text-text-2 hover:bg-surface-2">×</button>
    </div>
    <div className="divide-y divide-line px-[18px] pt-1 pb-3">
      {directoryGroups.map(([key, title, empty]) => <section key={key} aria-labelledby={`events-${key}`} className="py-2.5">
        <h3 id={`events-${key}`} className="text-[10px] font-extrabold tracking-[.12em] text-text-2 uppercase">{title}</h3>
        {groups[key].length === 0 && <p className="my-2 text-[13px] text-text-2">{empty}</p>}
        {groups[key].map(({ event, marketCount, season }) => {
          const { month, day } = eventDateParts(event.startsAt);
          const league = event.kind === "league";
          return <a key={event.id} href={eventPath(event.id)}
            className="flex min-h-11 items-center gap-3 rounded-lg px-1 py-1.5 text-text no-underline hover:bg-surface-2">
            <span aria-hidden="true" className={`grid h-[46px] w-[45px] shrink-0 content-center justify-items-center gap-0.5 rounded-lg border font-mono leading-none ${league
              ? "border-line bg-surface-2 text-c10" : "border-line-2 bg-surface-2 text-hype"}`}>
              {league ? <EventIcon league /> : <><small className="text-[9px] font-extrabold uppercase">{month}</small><b className="text-xl leading-none">{day}</b></>}
            </span>
            <span className="min-w-0 grow wrap-anywhere"><strong className="block text-[15px] font-extrabold">{event.name}</strong>
              <small className="block text-[11px] text-text-2">{eventDateRange(event)} · {season?.label ?? `${marketCount} ${marketCount === 1 ? "market" : "markets"}`}</small>
            </span>
            <span className="pr-1 text-lg text-text-2" aria-hidden="true">›</span>
          </a>;
        })}
      </section>)}
    </div>
  </aside>;
}
