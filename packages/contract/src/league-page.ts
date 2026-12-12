import { getEntry, TRADE_LIMIT } from "./state.ts";
import type { EventRecord, LeagueSnapshot, State, TradeRecord } from "./state.ts";

const dayMs = 86_400_000;
const weekMs = 7 * dayMs;
const zoneFormat = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "longOffset" });
const monthFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short" });
const playerNames = new Intl.Collator("en-US");
export const DEFAULT_SCORE_DAYS = 21;
export const LEAGUE_MARKET_REFUSAL = "Markets can only be linked to events.";

export function leagueDeadline(event: EventRecord) {
  return Date.parse(event.endsAt) + (event.scoreDays ?? DEFAULT_SCORE_DAYS) * dayMs;
}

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

export function leagueSeason(event: EventRecord, result: Pick<ReturnType<typeof leagueStandings>, "phase" | "pendingMarketIds">, now: number) {
  const { phase, pendingMarketIds } = result;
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
  const progress = phase === "live" ? elapsed(now) : phase === "preseason" ? 0 : weeks;
  const pending = pendingMarketIds.length;
  const label = phase === "live" ? `Week ${Math.floor(progress) + 1} of ${weeks}`
    : phase === "closed" ? `Closed, ${pending} ${pending === 1 ? "market" : "markets"} to settle`
    : phase === "final" ? "Final" : "Preseason";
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
      active: phase === "live" && progress >= fromWeek && progress < toWeek,
    };
  });
  return { label, segments };
}

function safeSum(...values: number[]) {
  return values.reduce((sum, value) => {
    const next = sum + value;
    if (!Number.isSafeInteger(next)) throw new Error("League score exceeds the safe integer range.");
    return next;
  }, 0);
}

function tradeScore(trade: TradeRecord, winner: string) {
  const { credits, shares, side, redeemed = 0, fee = 0 } = trade;
  const direction = trade.trade === "buy" ? 1 : -1;
  const cash = safeSum(-direction * credits, redeemed, -fee);
  const winningShares = safeSum(side === winner ? direction * shares : 0, -redeemed);
  return safeSum(cash, winningShares);
}

function rankLeagueRows(snapshot: LeagueSnapshot, playerName: (id: string) => string) {
  const rows = snapshot.rows.map(row => ({ ...row, name: playerName(row.userId) })).sort((left, right) => left.net !== right.net
    ? left.net > right.net ? -1 : 1
    : playerNames.compare(left.name, right.name) || left.userId.localeCompare(right.userId, "en-US"));
  let rank = 0;
  return rows.map((row, index) => {
    if (row.net !== rows[index - 1]?.net) rank = index + 1;
    return { ...row, rank };
  });
}

export function leaguePodium(snapshot: LeagueSnapshot) {
  if (snapshot.incomplete) return [];
  return rankLeagueRows(snapshot, id => id).flatMap(({ userId, net, rank }) =>
    rank === 1 || rank === 2 || rank === 3 ? [{ userId, net, place: rank } as const] : []);
}

export function leagueStandings(state: Pick<State, "trades" | "markets">, event: EventRecord, now: number,
  playerName: (id: string) => string = id => id) {
  const start = Date.parse(event.startsAt);
  const end = Date.parse(event.endsAt);
  const deadline = leagueDeadline(event);
  const phase = event.snapshot || now >= deadline ? "final" : now >= end ? "closed" : now >= start ? "live" : "preseason";
  const pending = new Set<string>();
  let snapshot = event.snapshot;
  if (!snapshot) {
    const counted = new Map<string, LeagueSnapshot["markets"][number]>();
    const players = new Map<string, { net: number; bets: Set<string> }>();
    let oldest = Infinity;
    for (const trade of state.trades) {
      const at = Date.parse(trade.at);
      oldest = Math.min(oldest, at);
      if (at < start || at >= end || trade.undoId) continue;
      const market = getEntry(state.markets, trade.marketId);
      if (!market || market.deletedAt) continue;
      const settlement = market.settlement;
      if (!settlement && now < deadline) pending.add(market.id);
      if (settlement?.status !== "resolved" || (settlement.settledAt && Date.parse(settlement.settledAt) > deadline)) continue;
      if (!counted.has(market.id)) {
        const { winner, settledAt } = settlement;
        counted.set(market.id, { id: market.id, winner, ...(settledAt !== undefined && { settledAt }) });
      }
      const player = players.get(trade.userId) ?? { net: 0, bets: new Set<string>() };
      player.net = safeSum(player.net, tradeScore(trade, settlement.winner));
      player.bets.add(market.id);
      players.set(trade.userId, player);
    }
    snapshot = {
      rows: [...players].map(([userId, { net, bets }]) => ({ userId, net, settledBets: bets.size })),
      markets: [...counted.values()].sort((left, right) =>
        (right.settledAt ? Date.parse(right.settledAt) : Number.MIN_SAFE_INTEGER)
        - (left.settledAt ? Date.parse(left.settledAt) : Number.MIN_SAFE_INTEGER)),
      incomplete: state.trades.length >= TRADE_LIMIT && oldest >= start,
    };
  }
  const rows = rankLeagueRows(snapshot, playerName);
  const maxMagnitude = Math.max(rows[0]?.net ?? 0, -(rows.at(-1)?.net ?? 0));
  const standings = rows.map(row => ({ ...row, bar: maxMagnitude ? Math.abs(row.net) / maxMagnitude : 0 }));
  return { rows: standings, countedMarketIds: snapshot.markets.map(market => market.id),
    pendingMarketIds: [...pending], phase, incomplete: snapshot.incomplete, snapshot };
}
