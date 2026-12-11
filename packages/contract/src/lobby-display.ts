import { HOUR, remainingParts } from "./countdown.ts";
import { findEvent } from "./event-page.ts";
import type { EventDirectory } from "./event-page.ts";
import { oddsPercent, outcomes, ranked } from "./lobby.ts";
import type { LobbyMarket } from "./lobby.ts";
import { isEventEnded } from "./state.ts";
import type { EventRecord, State } from "./state.ts";

const filters = [
  ["all", "All"], ["live", "Live"], ["soon", "Closing soon"], ["locked", "Awaiting result"],
] as const;

type LobbyStatus = (typeof filters)[number][0];
export type LobbyQuery = { event?: string | string[]; status?: string | string[] };

export function lobbyFilterPath(status: LobbyStatus, eventId?: string) {
  const params = new URLSearchParams();
  if (eventId) params.set("event", eventId);
  if (status !== "all") params.set("status", status);
  return params.size ? `/?${params}` : "/";
}

function matchesStatus(entry: LobbyMarket, status: LobbyStatus) {
  if (status === "all") return true;
  if (status === "live") return entry.status !== "locked";
  return entry.status === status;
}

export function lobbyFilters(state: State, entries: LobbyMarket[], query: LobbyQuery) {
  const selected = typeof query.event === "string" ? findEvent(state, query.event) : undefined;
  const candidates = selected ? entries.filter(entry => entry.event?.id === selected.id) : entries;
  const status = filters.find(([name]) => name === query.status)?.[0] ?? "all";
  const counts = { all: candidates.length, live: 0, soon: 0, locked: 0 };
  for (const entry of candidates) {
    counts[entry.status] += 1;
    if (entry.status === "soon") counts.live += 1;
  }
  const links = filters.map(([name, label]) => ({
    name, label, href: lobbyFilterPath(name, selected?.id), count: counts[name], active: name === status,
  }));
  return { candidates, selected, links, status, counts, matches: (entry: LobbyMarket) => matchesStatus(entry, status) };
}

const seasonDate = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
const week = 7 * 24 * HOUR;

function leagueSeason(start: number, end: number, now: number) {
  const weeks = Math.ceil((end - start) / week);
  const elapsed = Math.max(0, now - start);
  const currentWeek = Math.floor(elapsed / week) + 1;
  const length = Math.min(weeks, 13);
  const current = Math.floor((currentWeek - 1) * length / weeks);
  return {
    label: now < start ? "Preseason" : `Week ${currentWeek} of ${weeks}`,
    segments: Array.from({ length }, (_segment, index) =>
      index < current ? "done" : index === current && now >= start ? "current" : "pending"),
  };
}

function eventCountdown(start: number, end: number, now: number) {
  const upcoming = now < start;
  const { days, hours, minutes } = remainingParts((upcoming ? start : end) - now);
  const duration = days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m` : "<1m";
  return `${upcoming ? "Starts" : "Ends"} in ${duration}`;
}

export function lobbyEventDisplay(directory: EventDirectory | undefined, now: number) {
  const leagues = directory?.leagues ?? [];
  const events = [...(directory?.current ?? []), ...(directory?.upcoming ?? [])];
  const group = (label: string, items: { event: EventRecord }[]) => ({
    label, events: items.map(({ event }) => event),
  });
  const groups = [group("Leagues", leagues), group("Events", [...events, ...(directory?.past ?? [])])]
    .filter(({ events }) => events.length > 0);
  const upcoming = [...events, ...leagues].filter(({ event }) => !isEventEnded(event, now))
    .map(({ event, marketCount }) => {
      const start = Date.parse(event.startsAt);
      const end = Date.parse(event.endsAt);
      const league = event.kind === "league";
      const timing = league ? seasonDate.formatRange(start, end).replace(/\s*–\s*/, " to ") : eventCountdown(start, end, now);
      return {
        event, start, league, summary: `${timing} · ${marketCount} ${marketCount === 1 ? "market" : "markets"}`,
        season: league ? leagueSeason(start, end, now) : undefined,
      };
    }).sort((left, right) => left.start - right.start);
  return { groups, upcoming };
}

export function tickerContents(entries: readonly LobbyMarket[], onError?: (id: string, error: unknown) => void) {
  // Use a conservative text width and the smallest fixed item width to fill a 2560 px screen.
  const minimumHalfWidth = 2800;
  const characterWidth = 6;
  const fixedItemWidth = 58;
  const items = entries.flatMap(({ market, status }) => {
    try {
      const odds = market.choices ? ranked(market).slice(0, 3) : outcomes(market);
      const prices = odds.map(({ label, price, color }) => ({ text: `${label} ${oddsPercent(price)}%`, color }));
      const textLength = prices.reduce((length, price) => length + price.text.length, market.question.length);
      const estimatedWidth = fixedItemWidth + characterWidth * textLength;
      return [{ id: market.id, question: market.question, status, prices, estimatedWidth }];
    } catch (error) {
      if (!onError) throw error;
      onError(market.id, error);
      return [];
    }
  });
  const setWidth = items.reduce((width, item) => width + item.estimatedWidth, 0);
  const repeatCount = setWidth ? Math.ceil(minimumHalfWidth / setWidth) - 1 : 0;
  return { items, repeatCount };
}
