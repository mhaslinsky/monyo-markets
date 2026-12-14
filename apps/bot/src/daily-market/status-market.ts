import { dayMs, utc } from "./proposal.ts";
import type { StatusSource } from "./status-sources.ts";

const windowDays = 7;
const windowMs = windowDays * dayMs;
const minHistoryMs = 2 * windowMs;
const fetchTimeoutMs = 10_000;
const maxFeedBytes = 1024 * 1024;
const minuteMs = 60_000;
const hourMs = 60 * minuteMs;
const easternDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric",
});
const easternTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
});

function history(body: unknown, now: number) {
  if (!body || typeof body !== "object" || !("incidents" in body) || !Array.isArray(body.incidents)) return;
  const ids = new Set<string>();
  const outages: number[] = [];
  let oldest = now;
  for (const entry of body.incidents) {
    if (!entry || typeof entry !== "object") return;
    const { id, impact, created_at: createdAt } = entry as Record<string, unknown>;
    const time = utc(createdAt);
    if (typeof id !== "string" || !id || ids.has(id) || !Number.isFinite(time) || time > now
      || !["none", "minor", "major", "critical", "maintenance"].some(level => level === impact)) return;
    ids.add(id);
    oldest = Math.min(oldest, time);
    if (impact === "major" || impact === "critical") outages.push(time);
  }
  return { oldest, outages: outages.sort((first, second) => first - second) };
}

function historicalLine(oldest: number, outages: number[], now: number) {
  if (now - oldest < minHistoryMs) return;

  const frequencies = new Map<number, number>();
  let windows = 0;
  let total = 0;
  let startIndex = 0;
  let endIndex = 0;
  let lastEnd = oldest;
  for (let start = oldest; start + windowMs <= now; start += dayMs) {
    lastEnd = start + windowMs;
    while (endIndex < outages.length && outages[endIndex] < lastEnd) endIndex++;
    while (startIndex < endIndex && outages[startIndex] < start) startIndex++;
    const count = endIndex - startIndex;
    frequencies.set(count, (frequencies.get(count) ?? 0) + 1);
    windows++;
    total += count;
  }

  let hits = windows;
  let bestHits = 0;
  let threshold = 1;
  let bestGap = Infinity;
  for (let candidate = 1; candidate <= outages.length + 1; candidate++) {
    hits -= frequencies.get(candidate - 1) ?? 0;
    const gap = Math.abs(2 * hits - windows);
    if (gap < bestGap) {
      bestGap = gap;
      bestHits = hits;
      threshold = candidate;
    }
  }

  return {
    threshold, lastEnd, average: (total / windows).toFixed(1),
    percent: Math.round(100 * bestHits / windows),
  };
}

const stamp = String.raw`[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M ET`;
const outageQuestion = new RegExp(String.raw`^Will (.+) have \d+ or more major or critical outages from ${stamp} to ${stamp}\?$`);

/** The source name of a question built by statusMarket, ignoring its line and dates. */
export function outageMarketSource(question: string): string | undefined {
  return outageQuestion.exec(question)?.[1];
}

async function readFeed(response: Response) {
  if (!response.body) return { error: "invalid status history" } as const;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxFeedBytes) {
        void reader.cancel().catch(() => {});
        return { error: "status feed too large" } as const;
      }
      parts.push(decoder.decode(chunk.value, { stream: true }));
    }
  } finally {
    reader.releaseLock();
  }
  parts.push(decoder.decode());
  const body: unknown = JSON.parse(parts.join(""));
  return { body } as const;
}

export async function statusMarket(source: StatusSource, now: number, fetchStatus: typeof fetch, caller: AbortSignal) {
  let feed: Awaited<ReturnType<typeof readFeed>>;
  try {
    const response = await fetchStatus(`${source.apiBase}/api/v2/incidents.json`, {
      redirect: "error", signal: AbortSignal.any([caller, AbortSignal.timeout(fetchTimeoutMs)]),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return "status fetch failed";
    }
    feed = await readFeed(response);
  } catch {
    return "status fetch failed";
  }

  if (feed.error) return feed.error;
  const covered = history(feed.body, now);
  if (!covered) return "invalid status history";
  const line = historicalLine(covered.oldest, covered.outages, now);
  if (!line) return "insufficient history";

  const closeAt = Math.ceil(now / minuteMs) * minuteMs + dayMs;
  const end = closeAt + windowMs;
  const startTime = `${easternTime.format(closeAt)} ET`;
  const endTime = `${easternTime.format(end)} ET`;
  const target = `${line.threshold} or more`;
  const question = `Will ${source.name} have ${target} major or critical outages from ${startTime} to ${endTime}?`;
  const criteria = [
    `YES if ${source.historyUrl} lists ${target} distinct incidents opened from ${startTime} (inclusive) to ${endTime} (exclusive).`,
    "Count major or critical impact (orange or red) as listed at decision time. Exclude minor incidents and scheduled maintenance. Otherwise NO.",
    `History averaged ${line.average} per ${windowDays} days from ${easternDate.format(covered.oldest)} to ${easternDate.format(line.lastEnd)}. ${target} in ${line.percent}% of windows.`,
  ].join(" ");
  return { kind: "create", marketKind: "binary", question, criteria, closeAt, decideAt: end + hourMs } as const;
}
