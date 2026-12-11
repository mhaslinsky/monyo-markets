import { filters as marketStatuses, lobbyFilterPath } from "@monyo-markets/contract/lobby-display";
import type { lobbyEventDisplay, lobbyFilters } from "@monyo-markets/contract/lobby-display";
import { EventIcon, eventPath } from "../event-links.tsx";

type Filters = Pick<ReturnType<typeof lobbyFilters>, "links" | "selected" | "status">;
type Groups = ReturnType<typeof lobbyEventDisplay>["groups"];

export function StatusRadios({ counts }: { counts: ReturnType<typeof lobbyFilters>["counts"] }) {
  return <div className="chips" role="radiogroup" aria-label="Filter markets">
    {marketStatuses.map(([name, label]) => <label key={name} className={name === "soon" ? "chip chip-soon" : "chip"}>
      <input type="radio" name="market-filter" id={`filter-${name}`} defaultChecked={name === "all"} />
      {`${label} `}<b>{counts[name]}</b>
    </label>)}
  </div>;
}

export function MarketFilters({ filters, groups }: { filters: Filters; groups: Groups }) {
  const { links, selected, status } = filters;
  const eventLabel = selected?.name ?? "All events";
  return <div id="market-filters" className="mb-3 flex scroll-mt-28 flex-wrap justify-between gap-1.5 min-[640px]:gap-3">
    <nav aria-label="Filter markets" className={[
      "grid min-w-0 flex-1 grid-cols-[44px_44px_minmax(44px,1fr)_minmax(44px,1fr)] rounded-lg border border-line-2 bg-surface p-0.5",
      "min-[640px]:flex min-[640px]:flex-none min-[640px]:gap-1.5 min-[640px]:border-none min-[640px]:bg-transparent min-[640px]:p-0",
    ].join(" ")}>
      {links.map(({ name, label, href, count, active }) => <a key={name} id={`filter-${name}`}
        href={`${href}#market-filters`} aria-current={active ? "true" : undefined}
        className={[
          "inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md px-1 text-center text-[11px]/[1.12] font-extrabold no-underline",
          "min-[640px]:rounded-full min-[640px]:border min-[640px]:px-3.5 min-[640px]:text-[13px]",
          active ? "border-text bg-text text-bg" : "border-line-2 bg-surface text-text-2 hover:text-text",
        ].join(" ")}>
        {`${label} `}<b className="sr-only font-mono text-[11px] opacity-80 min-[640px]:not-sr-only">{count}</b>
      </a>)}
    </nav>
    {groups.length > 0 && <>
      <button type="button" popoverTarget="lobby-event-picker" aria-label={`Filter by event: ${eventLabel}`}
        className={[
          "flex min-h-11 w-[108px] cursor-pointer items-center gap-1 rounded-lg border border-line-2 bg-surface px-1.5 text-[11px]! font-extrabold!",
          "hover:border-hype min-[640px]:w-[225px] min-[640px]:gap-2.5 min-[640px]:px-3 min-[640px]:text-[13px]!",
          "[anchor-name:--lobby-event-filter] [&_svg]:size-3.5",
        ].join(" ")}>
        <span className="text-text-2"><EventIcon league={selected?.kind === "league"} /></span>
        <span className="min-w-0 flex-1 truncate text-left">{eventLabel}</span>
        <span aria-hidden="true" className="mr-0.5 size-1.5 shrink-0 rotate-45 border-r-2 border-b-2 border-text-2" />
      </button>
      <div id="lobby-event-picker" popover="auto" className={[
        "fixed inset-0 m-auto max-h-[min(420px,70dvh)] w-[min(280px,calc(100vw_-_32px))] overflow-auto rounded-lg border border-line-2 bg-surface p-1.5 text-text shadow-2xl",
        "supports-[top:anchor(bottom)]:inset-auto supports-[top:anchor(bottom)]:m-0 supports-[top:anchor(bottom)]:mt-1",
        "supports-[top:anchor(bottom)]:[top:anchor(bottom)] supports-[top:anchor(bottom)]:[right:anchor(right)]",
        "[position-anchor:--lobby-event-filter] [position-try-fallbacks:flip-block,flip-inline,flip-block_flip-inline]",
      ].join(" ")}>
        <FilterOption href={lobbyFilterPath(status)} active={!selected}>All events</FilterOption>
        {groups.map(({ label, events }) => <section key={label} aria-label={label} className="mt-1 border-t border-line pt-1">
          <h3 className="px-2 pt-1 text-[10px] font-extrabold tracking-widest text-text-2 uppercase">{label}</h3>
          {events.map(event => <FilterOption key={event.id} href={lobbyFilterPath(status, event.id)} active={selected?.id === event.id}>
            {event.name}
          </FilterOption>)}
        </section>)}
      </div>
    </>}
  </div>;
}

function FilterOption({ href, active, children }: { href: string; active: boolean; children: string }) {
  return <a href={href} aria-current={active ? "true" : undefined}
    className="flex min-h-11 items-center rounded-md px-2 text-sm font-bold text-text no-underline wrap-anywhere hover:bg-surface-2 aria-[current=true]:bg-surface-3">
    {children}
  </a>;
}

export function EventFilterSummary({ event, status, count }: {
  event: NonNullable<Filters["selected"]>; status: Filters["status"]; count: number;
}) {
  const action = "inline-flex min-h-11 min-w-11 items-center justify-center px-1.5 text-xs font-extrabold no-underline hover:underline";
  return <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 rounded-lg border border-line bg-surface-2 px-3 text-sm font-bold">
    <span className="py-1 wrap-anywhere">{`${event.name} · ${count} ${count === 1 ? "market" : "markets"}`}</span>
    <div className="ml-auto flex items-center gap-1.5">
      <a className={`${action} gap-1 text-hype`} href={eventPath(event.id)}>{event.kind === "league" ? "View league" : "View event"} <span aria-hidden="true">↗</span></a>
      <a className={`${action} text-text-2`} href={lobbyFilterPath(status)}>Clear</a>
    </div>
  </div>;
}
