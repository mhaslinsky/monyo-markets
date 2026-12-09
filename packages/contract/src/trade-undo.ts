import { createHash } from "node:crypto";
import { getEntry, isUtcDate, TRADE_LIMIT } from "./state.ts";
import type { Position, State, TeamingFlag, TradeRecord } from "./state.ts";

export type TradeWindow = { startAt: string; endAt: string };
export type UndoTrades = TradeWindow & { kind: "undoTrades"; marketId: string; preview?: string };

const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
});
export const tradeUndoTime = (at: string) => eastern.format(Date.parse(at));

export function isTradeWindow(startAt: unknown, endAt: unknown): boolean {
  return isUtcDate(startAt) && isUtcDate(endAt) && startAt <= endAt;
}

export function flaggedTradeWindow(flag: TeamingFlag, trades: readonly TradeRecord[]): TradeWindow {
  let endAt = flag.relatedAt ?? flag.at;
  if (flag.relatedAt === undefined) {
    for (const player of flag.counterparties) {
      let paid = 0;
      let received = 0;
      let latest = flag.at;
      for (const trade of trades) {
        if (trade.marketId !== flag.marketId || trade.userId !== player.userId || trade.at < flag.boughtAt
          || Date.parse(trade.at) - Date.parse(flag.at) > 3_600_000) continue;
        paid += trade.trade === "buy" ? trade.credits : 0;
        const cashOut = trade.trade === "sell" ? trade.credits : trade.redeemed ?? 0;
        received += cashOut;
        if (cashOut && trade.at > latest) latest = trade.at;
        if (trade.at >= flag.at && paid === player.paid && received === player.received) {
          if (latest > endAt) endAt = latest;
          break;
        }
      }
    }
  }
  return { startAt: flag.boughtAt, endAt };
}

export function planTradeUndo(state: State, marketId: string, { startAt, endAt }: TradeWindow) {
  const market = getEntry(state.markets, marketId);
  if (!market || market.settlement) throw new Error("Only unsettled markets support trade undo.");
  if (!isTradeWindow(startAt, endAt)) throw new Error("Enter a valid trade window.");
  if (state.trades.length >= TRADE_LIMIT && startAt <= state.trades[0].at && market.createdAt <= state.trades[0].at) {
    throw new Error("The window may include trades no longer in history.");
  }
  const trades = state.trades.filter(trade => trade.marketId === marketId && !trade.undoId && trade.at >= startAt && trade.at <= endAt)
    .reverse().sort((left, right) => right.at.localeCompare(left.at));
  if (!trades.length) throw new Error("No trades to undo in this window.");
  const players = new Map<string, { position: Position; delta: number; balance: number; trades: TradeRecord[] }>();
  for (const trade of trades) {
    const { userId, side, shares, credits, redeemed = 0 } = trade;
    const held = getEntry(market.positions, userId);
    const player = getEntry(state.players, userId);
    if (!held || !player) throw new Error(`${userId} has no position for the ${trade.trade} ${side} at ${tradeUndoTime(trade.at)} ET.`);
    const change = players.get(userId) ?? { position: { ...held, shares: { ...held.shares } }, delta: 0, balance: player.balance, trades: [] };
    const direction = trade.trade === "buy" ? 1 : -1;
    change.position.shares[side] -= direction * shares;
    if (redeemed) {
      change.position.shares.YES += redeemed;
      change.position.shares.NO += redeemed;
    }
    change.delta += direction * credits - redeemed;
    change.trades.push(trade);
    players.set(userId, change);
  }
  const conflicts: string[] = [];
  for (const [userId, change] of players) {
    change.balance += change.delta;
    change.position.netCredits += change.delta;
    const counts = [change.balance, change.delta, change.position.netCredits, ...Object.values(change.position.shares)];
    const problems = [];
    if (change.balance < 0) problems.push("a balance below zero");
    if (Object.values(change.position.shares).some(shares => shares < 0)) problems.push("negative shares");
    if (counts.some(count => !Number.isSafeInteger(count))) problems.push("amounts outside the supported range");
    if (problems.length) {
      const fills = change.trades.map(trade => `${trade.trade} ${trade.shares} ${trade.side} at ${tradeUndoTime(trade.at)} ET`);
      conflicts.push(`${userId} would have ${problems.join(" and ")} after undoing ${fills.join(", ")}.`);
    }
  }
  const preview = createHash("sha256").update(JSON.stringify([trades, Array.from(players, ([userId, change]) =>
    [userId, change.delta, change.balance, change.position.shares, change.position.netCredits])])).digest("hex");
  return { market, trades, players, conflicts, preview };
}
