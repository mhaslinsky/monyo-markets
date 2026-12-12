import type { lobbyEventDisplay } from "@monyo-markets/contract/lobby-display";
import { eventDateParts, eventPath, eventsPopoverId } from "../event-links.tsx";

type Upcoming = ReturnType<typeof lobbyEventDisplay>["upcoming"];

export function UpcomingEvents({ items }: { items: Upcoming }) {
  return <aside aria-labelledby="upcoming-events-title" className="flex min-w-0 flex-col overflow-hidden rounded-[18px] border border-line bg-surface [box-shadow:var(--shadow)]">
    <header className="flex flex-wrap items-center justify-between gap-x-2 px-3 wide:min-h-[53px] wide:px-[18px]">
      <h2 id="upcoming-events-title" className="py-1 text-base font-black tracking-tight uppercase italic wide:text-[22px]">Upcoming events</h2>
      <button type="button" popoverTarget={eventsPopoverId}
        className="inline-flex min-h-11 min-w-11 cursor-pointer items-center gap-2 border-0 bg-transparent px-0.5 text-xs font-extrabold text-hype hover:underline">
        All events <span aria-hidden="true">→</span>
      </button>
    </header>
    <ul className="m-0 flex flex-1 list-none flex-col p-0">
      {items.map(({ event, league, summary, season }) => {
        const { month, day } = eventDateParts(event.startsAt);
        return <li key={event.id} className="flex flex-1 border-t border-line">
          <a href={eventPath(event.id)}
            className="flex min-h-11 w-full items-center gap-2.5 px-3 py-2 text-text no-underline hover:bg-surface-2 wide:gap-3 wide:px-[18px] wide:py-3">
            <span aria-hidden="true" className={`grid h-[37px] w-8 shrink-0 content-center justify-items-center gap-0.5 rounded-md
              border font-mono leading-none wide:h-[46px] wide:w-[45px] wide:rounded-lg ${league
              ? "border-c10/30 bg-c10/10 text-c10" : "border-hype/30 bg-hype/10 text-hype"}`}>
              <small className="text-[8px] font-extrabold tracking-wider uppercase wide:text-[9px]">{month}</small>
              <b className="text-base leading-none wide:text-xl wide:leading-none">{day}</b>
            </span>
            <span className="min-w-0 flex-1">
              <strong className="flex flex-wrap items-center gap-x-1.5 text-sm/[1.15] font-extrabold wrap-anywhere wide:text-base">{event.name}
                {league && <span className="rounded-full border border-c10 bg-c10/10 px-1.5 py-0.5 text-[9px] font-black tracking-wider text-c10 uppercase">League</span>}
              </strong>
              <small className="mt-0.5 block text-[11px] text-text-2 wide:text-xs">{summary}</small>
              {season && <span className="mt-1 flex items-center gap-2">
                <span aria-hidden="true" className="flex h-1.5 min-w-0 flex-1 gap-0.5">
                  {season.segments.map(({ value, active }, index) => <progress key={index} max={1} value={value}
                    className={`h-full min-w-0 flex-1 appearance-none overflow-hidden rounded-xs border-0 bg-surface-3
                      [&::-webkit-progress-bar]:bg-surface-3 [&::-webkit-progress-value]:bg-c10 [&::-moz-progress-bar]:bg-c10
                      ${active ? "outline-1 outline-c10/60" : ""}`} />)}
                </span>
                <small className="shrink-0 font-mono text-[10px] font-bold text-text-2">{season.label}</small>
              </span>}
            </span>
            <span className="px-0.5 text-base text-hype" aria-hidden="true">›</span>
          </a>
        </li>;
      })}
    </ul>
  </aside>;
}
