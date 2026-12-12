import type { EventRecord, PlayerDisplay } from "@monyo-markets/contract";
import { EventIcon } from "../../event-links.tsx";
import { Icon } from "../../site-icons.tsx";

export type MarketEvent = Pick<EventRecord, "id" | "name" | "kind">;
export type CreateMarketOption = {
  id: string;
  question: string;
  event?: MarketEvent;
  excludedPlayers: PlayerDisplay[];
  close: string;
  decide: string;
  choices: { value: string; outcome: string; price: number }[];
};
export type LegSelection = { value: string; unavailable?: string };

export function CreateEventIcon({ event }: { event?: MarketEvent }) {
  return <span className={event?.kind === "league" ? "text-c10" : ""}>
    <EventIcon league={event?.kind === "league"} />
  </span>;
}

export function CreateEventChip({ event }: { event: MarketEvent }) {
  return <span className="inline-flex max-w-full items-center gap-1 rounded-md border border-line-2 bg-surface-2 px-1.5 py-0.5 text-[11px] font-bold text-text-2 wrap-anywhere [&_svg]:size-3">
    <CreateEventIcon event={event} />{event.name}
  </span>;
}

function MarketRows({ markets, legs, onPick, showEvents }: {
  markets: CreateMarketOption[]; legs: LegSelection[]; showEvents: boolean;
  onPick: (market: CreateMarketOption, value: string) => void;
}) {
  return markets.map(market => {
    const picked = market.choices.find(choice => legs.some(leg => leg.value === choice.value && !leg.unavailable));
    return <div key={market.id} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t border-line px-2 py-[5px] wide:px-3 wide:py-[7px] ${picked ? "bg-hype/5" : ""}`}>
      <div className="grid justify-items-start gap-1 text-[13px]/tight font-extrabold wrap-anywhere">
        <span>{market.question}</span>
        {showEvents && market.event && <CreateEventChip event={market.event} />}
      </div>
      <div className="flex max-w-[140px] flex-wrap justify-end gap-1 wide:max-w-[260px]">
        {market.choices.map(({ value, outcome, price }) => {
          const selected = value === picked?.value;
          const odds = `${Math.round(price / 100)}%`;
          const color = outcome === "NO" ? "border-no/50 bg-no-tint text-no"
            : outcome === "YES" ? "border-yes/50 bg-yes-tint text-yes" : "border-hype/50 bg-hype/10 text-hype";
          return <button key={value} type="button" aria-pressed={selected}
            aria-label={`${outcome} for ${market.question}, ${odds}`}
            disabled={legs.length >= 4 && !picked} onClick={() => onPick(market, value)}
            className={`grid min-h-11 min-w-11 max-w-full cursor-pointer appearance-none content-center rounded-lg border px-1.5 py-0.5 font-mono! text-[10px]/tight! font-extrabold! hover:border-hype focus-visible:outline-hype disabled:cursor-default disabled:opacity-50 wide:min-h-8 ${selected ? color : "border-line-2 bg-transparent text-text-2"}`}>
            <span className="choice-name" title={outcome}>{selected && <span aria-hidden="true">✓ </span>}{outcome}</span>
            <span className="font-mono">{odds}</span>
          </button>;
        })}
      </div>
    </div>;
  });
}

export function ParlayPicker({ event, markets, legs, onPick, onRemove }: {
  event?: MarketEvent; markets: CreateMarketOption[]; legs: LegSelection[];
  onPick: (market: CreateMarketOption, value: string) => void; onRemove: (value: string) => void;
}) {
  const local = event ? markets.filter(market => market.event?.id === event.id) : markets;
  const others = event ? markets.filter(market => market.event?.id !== event.id) : [];
  return <fieldset className="m-0 min-w-0 border-0 p-0">
    <legend className="sr-only">Parlay legs</legend>
    <div className="mb-2 flex justify-between gap-2 text-sm font-extrabold">
      <span aria-hidden="true">Parlay legs</span>
      <span className="font-mono text-xs text-text-2" role="status">{legs.filter(leg => !leg.unavailable).length} of 4 picked</span>
    </div>
    {legs.filter(leg => leg.unavailable !== undefined).map(leg => <div key={leg.value} className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-no/50 px-2 text-sm text-no">
      <span>Unavailable · {leg.unavailable}</span>
      <button type="button" className="btn btn-ghost shrink-0" aria-label={`Remove unavailable leg: ${leg.unavailable}`}
        onClick={() => onRemove(leg.value)}>Remove</button>
    </div>)}
    <div className="overflow-hidden rounded-[10px] border border-line-2">
      <div className="flex items-center gap-2 bg-surface-2 px-3 py-2 text-[11px] font-extrabold tracking-widest text-text-2 uppercase wrap-anywhere [&_svg]:size-3.5">
        {event && <CreateEventIcon event={event} />}{event ? `${event.name} markets` : "Open markets"}
      </div>
      {local.length === 0 && <p className="m-0 border-t border-line px-3 py-2 text-sm text-text-2">No open markets</p>}
      <MarketRows markets={local} legs={legs} onPick={onPick} showEvents={!event} />
      {others.length > 0 && <details className="border-t border-line">
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 bg-surface-2 px-3 text-sm font-bold text-text-2">
          Other open markets ({others.length})<Icon name="chevronDown" />
        </summary>
        <MarketRows markets={others} legs={legs} onPick={onPick} showEvents />
      </details>}
    </div>
  </fieldset>;
}
