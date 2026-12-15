import { parallelSearch } from "./news.ts";
import type { NewsItem } from "./news.ts";
import { dayMs } from "./proposal.ts";

export type EventsResult = { items: NewsItem[]; missing: { group: string; reason: string }[] };

const horizonDays = 14;
const lookbackDays = 3;
// One search per group: a single combined search returned only earnings and economic calendars.
const groups = [
  { group: "markets", subject: "company earnings reports and US economic data releases such as CPI, PPI, jobs, retail sales and Fed decisions",
    queries: ["earnings calendar this week and next week", "economic calendar upcoming data releases"] },
  { group: "sports", subject: "major sports games and matchups in the NFL, NBA, NHL, college football and soccer",
    queries: ["NFL schedule this week", "NBA games schedule upcoming", "biggest upcoming sports matchups"] },
  { group: "culture", subject: "movie releases, video game releases, product launches and tech keynotes",
    queries: ["movies releasing in theaters next two weeks", "video game release dates this month", "upcoming product launch event and keynote dates"] },
];

// Round-robin across groups so the request's byte cap, which drops from the end, trims every group evenly.
function interleaved(lists: NewsItem[][]): NewsItem[] {
  const longest = Math.max(0, ...lists.map((list) => list.length));
  return Array.from({ length: longest }, (_unused, rank) => lists.flatMap((list) => list.slice(rank, rank + 1))).flat();
}

export async function searchEvents(key: string | undefined, fetchEvents: typeof fetch, now: number, caller: AbortSignal): Promise<EventsResult> {
  if (!key) return { items: [], missing: [{ group: "all", reason: "no-key" }] };
  const [start, end] = [now, now + horizonDays * dayMs].map((time) => new Date(time).toISOString().slice(0, 10));
  const results = await Promise.all(groups.map(({ subject, queries }) => parallelSearch(key, fetchEvents, caller, {
    objective: `Scheduled upcoming ${subject} between ${start} and ${end}, each with its date.`,
    queries,
    maxResults: 5,
    excerptChars: 300,
    afterDate: new Date(now - lookbackDays * dayMs).toISOString().slice(0, 10),
  })));
  return {
    items: interleaved(results.map((result) => result.kind === "ok" ? result.items : [])),
    missing: results.flatMap((result, index) => result.kind === "missing" ? [{ group: groups[index].group, reason: result.reason }] : []),
  };
}

export function eventsLog({ items, missing }: EventsResult): string {
  const reasons = missing.map(({ group, reason }) => `${group}:${reason}`).join(",");
  if (!items.length) return `missing ${[...new Set(missing.map(({ reason }) => reason))].join(",") || "empty"}`;
  return missing.length ? `${items.length} events-missing=${reasons}` : String(items.length);
}
