import { settledNetCredits } from "./results.ts";
import type { EventTiming } from "./event-page.ts";
import type { EventRecord, Market } from "./state.ts";

const dayMs = 86_400_000;
const weekMs = 7 * dayMs;
const zoneFormat = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "longOffset" });
const monthFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short" });
const playerNames = new Intl.Collator("en-US");

function easternOffset(instant: number) {
  const zone = zoneFormat.formatToParts(instant).find(part => part.type === "timeZoneName")!.value;
  const [hours, minutes = 0, seconds = 0] = zone.slice(4).split(":").map(Number);
  return (zone[3] === "-" ? -1 : 1) * ((hours * 60 + minutes) * 60 + seconds) * 1000;
}

function easternInstant(local: number) {
  const before = local - easternOffset(local - dayMs);
  const after = local - easternOffset(local + dayMs);
  // Pick the first occurrence in a fall overlap and advance through a spring gap.
  if (before + easternOffset(before) === local) return before;
  return after + easternOffset(after) === local ? after : Math.max(before, after);
}

export function leagueSeason(event: EventRecord, timing: EventTiming, now: number) {
  const start = Date.parse(event.startsAt);
  const end = Date.parse(event.endsAt);
  const localStart = start + easternOffset(start);
  const localEnd = end + easternOffset(end);
  const boundary = (week: number) => week === 0 ? start : easternInstant(localStart + week * weekMs);
  const elapsed = (instant: number) => {
    let week = Math.max(0, Math.floor((instant + easternOffset(instant) - localStart) / weekMs));
    if (week > 0 && instant < boundary(week)) week--;
    else if (instant >= boundary(week + 1)) week++;
    const from = boundary(week);
    return week + (instant - from) / (boundary(week + 1) - from);
  };
  const weeks = Math.max(1, Math.ceil(elapsed(end)));
  const progress = timing === "past" ? weeks : timing === "upcoming" ? 0 : elapsed(now);
  const currentWeek = timing === "current" ? Math.floor(progress) + 1 : 0;
  const label = timing === "past" ? "Final" : timing === "upcoming" ? "Preseason" : `Week ${currentWeek} of ${weeks}`;
  const segmentCount = Math.min(weeks, 26);
  const weeksPerSegment = weeks / segmentCount;
  const month = new Date(localStart);
  month.setUTCDate(1);
  month.setUTCHours(0, 0, 0, 0);
  const segments = Array.from({ length: segmentCount }, (_, index) => {
    const fromWeek = index * weeksPerSegment;
    const toWeek = (index + 1) * weeksPerSegment;
    const monthCutoff = index === segmentCount - 1 ? localEnd
      : Math.min(localEnd, localStart + (toWeek - weeksPerSegment / 2) * weekMs);
    const months: string[] = [];
    if (month.getTime() < monthCutoff) {
      months.push(monthFormat.format(month));
      if (weeksPerSegment > 1) {
        const next = new Date(monthCutoff);
        month.setUTCFullYear(next.getUTCFullYear(), next.getUTCMonth(), 1);
      }
      if (month.getTime() < monthCutoff) month.setUTCMonth(month.getUTCMonth() + 1);
      if (month.getTime() < monthCutoff) {
        months.push(monthFormat.format(month));
        month.setUTCMonth(month.getUTCMonth() + 1);
      }
    }
    return {
      months,
      value: Math.max(0, Math.min(1, (progress - fromWeek) / weeksPerSegment)),
      active: timing === "current" && progress >= fromWeek && progress < toWeek,
    };
  });
  return { label, segments };
}

type Standing = { userId: string; name: string; net: bigint; settledBets: number };

export function leagueStandings(markets: Market[], playerName: (id: string) => string) {
  const players = new Map<string, Standing>();
  for (const market of markets) {
    if (market.deletedAt || market.settlement?.status !== "resolved") continue;
    for (const [userId, position] of Object.entries(market.positions)) {
      const net = settledNetCredits(position);
      if (net === 0 && Object.values(position.shares).every(shares => shares === 0)) continue;
      const row = players.get(userId) ?? { userId, name: playerName(userId), net: 0n, settledBets: 0 };
      row.net += BigInt(net);
      row.settledBets++;
      players.set(userId, row);
    }
  }
  const rows = [...players.values()].sort((left, right) => left.net !== right.net
    ? left.net > right.net ? -1 : 1
    : playerNames.compare(left.name, right.name) || left.userId.localeCompare(right.userId, "en-US"));
  const maxNet = rows[0]?.net ?? 0n;
  const minNet = rows.at(-1)?.net ?? 0n;
  const maxMagnitude = Number(maxNet > -minNet ? maxNet : -minNet);
  let rank = 0;
  return rows.map((row, index) => {
    if (row.net !== rows[index - 1]?.net) rank = index + 1;
    return { ...row, rank, bar: maxMagnitude ? Math.abs(Number(row.net)) / maxMagnitude : 0 };
  });
}
