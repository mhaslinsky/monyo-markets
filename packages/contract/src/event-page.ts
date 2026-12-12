import type { LobbyMarket } from "./lobby.ts";
import { leagueSeason, leagueStandings } from "./league-page.ts";
import { getEntry, isEventEnded, isMarketId } from "./state.ts";
import type { EventRecord, State } from "./state.ts";

export type EventTiming = "current" | "upcoming" | "past";

export function eventTiming(event: EventRecord, now: number): EventTiming {
  if (isEventEnded(event, now)) return "past";
  return now < Date.parse(event.startsAt) ? "upcoming" : "current";
}

export function findEvent(state: State, id: string | undefined) {
  const event = state.events && isMarketId(id) ? getEntry(state.events, id) : undefined;
  return event?.id === id ? event : undefined;
}

export function eventDirectory(state: State, now: number) {
  const groups: Record<"leagues" | EventTiming, { event: EventRecord; marketCount: number }[]> = {
    leagues: [], current: [], upcoming: [], past: [],
  };
  const counts = new Map<string, number>();
  for (const market of Object.values(state.markets)) {
    if (market.eventId && !market.deletedAt) counts.set(market.eventId, (counts.get(market.eventId) ?? 0) + 1);
  }
  const events = Object.values(state.events ?? {})
    .sort((left, right) => Date.parse(left.startsAt) - Date.parse(right.startsAt));
  for (const event of events) {
    const group = event.kind === "league" ? "leagues" : eventTiming(event, now);
    groups[group].push({ event, marketCount: counts.get(event.id) ?? 0 });
  }
  groups.past.reverse();
  return groups;
}

export type EventDirectory = ReturnType<typeof eventDirectory>;

export function eventPage(state: State, event: EventRecord, candidates: readonly LobbyMarket[], now: number,
  playerName: (id: string) => string) {
  const open: LobbyMarket[] = [];
  const parlays: LobbyMarket[] = [];
  const awaiting: LobbyMarket[] = [];
  for (const entry of candidates) {
    const stored = getEntry(state.markets, entry.market.id);
    if (stored?.eventId !== event.id || stored.deletedAt) continue;
    if (entry.status === "locked") awaiting.push(entry);
    else if (entry.market.legs) parlays.push(entry);
    else open.push(entry);
  }
  const settled = Object.values(state.markets)
    .filter(market => market.eventId === event.id && market.settlement && !market.deletedAt)
    .sort((left, right) => Date.parse(right.settlement?.settledAt ?? right.closeAt) -
      Date.parse(left.settlement?.settledAt ?? left.closeAt));
  const timing = eventTiming(event, now);
  const league = event.kind === "league" ? { season: leagueSeason(event, timing, now), standings: leagueStandings(settled, playerName) } : undefined;
  return { timing, open, parlays, awaiting, settled, league };
}

export type LeaguePage = NonNullable<ReturnType<typeof eventPage>["league"]>;
