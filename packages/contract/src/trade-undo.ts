import { createHash } from "node:crypto";
import { assertChoiceLimit } from "./pricing.ts";
import { getEntry, isUtcDate, TRADE_LIMIT } from "./state.ts";
import type { Market, Position, State, TeamingFlag, TradeRecord } from "./state.ts";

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

function tradeDescription(trade: TradeRecord) {
  const redemption = trade.redeemed ? ` and cash out ${trade.redeemed} pairs` : "";
  return `${trade.trade} ${trade.shares} ${trade.side}${redemption} at ${tradeUndoTime(trade.at)} ET`;
}

function applyShares(shares: Position["shares"], trade: TradeRecord, direction: 1 | -1) {
  shares[trade.side] += direction * (trade.trade === "buy" ? trade.shares : -trade.shares);
  if (trade.redeemed) {
    shares.YES -= direction * trade.redeemed;
    shares.NO -= direction * trade.redeemed;
  }
}

function hasNegativeShares(shares: Position["shares"]) {
  return Object.values(shares).some(count => count < 0);
}

function laterTradeConflict(finalShares: Position["shares"], laterTrades: TradeRecord[]) {
  const shares = { ...finalShares };
  // Remove the later fills to recover the holdings immediately after the undo window.
  for (const trade of laterTrades.toReversed()) applyShares(shares, trade, -1);
  for (const trade of laterTrades) {
    applyShares(shares, trade, 1);
    if (hasNegativeShares(shares)) return trade;
  }
}

export function planTradeUndo(state: State, marketId: string, { startAt, endAt }: TradeWindow) {
  const market = getEntry(state.markets, marketId);
  if (!market || market.settlement) throw new Error("Only unsettled markets support trade undo.");
  if (!isTradeWindow(startAt, endAt)) throw new Error("Enter a valid trade window.");
  const trades = tradesToUndo(state, market, startAt, endAt);
  if (!trades.length) throw new Error("No trades to undo in this window.");
  const plan = tradeReversal(state, market, trades, endAt);
  const preview = createHash("sha256").update(JSON.stringify([trades, Array.from(plan.players, ([userId, change]) =>
    [userId, change.delta, change.balance, change.position.shares, change.position.netCredits])])).digest("hex");
  return { ...plan, preview };
}

export function tradesToUndo(state: State, market: Market, startAt: string, endAt?: string) {
  if (state.trades.length >= TRADE_LIMIT && startAt <= state.trades[0].at && market.createdAt <= state.trades[0].at) {
    throw new Error("The window may include trades no longer in history.");
  }
  return state.trades.filter(trade => trade.marketId === market.id && !trade.undoId && trade.at >= startAt
    && (endAt === undefined || trade.at <= endAt))
    .reverse().sort((left, right) => right.at.localeCompare(left.at));
}

export function tradeReversal(state: State, market: Market, trades: TradeRecord[], endAt?: string) {
  const players = new Map<string, { position: Position; delta: number; fee: number; balance: number; trades: TradeRecord[] }>();
  for (const trade of trades) {
    const { userId, side, credits, redeemed = 0, fee = 0 } = trade;
    const held = getEntry(market.positions, userId);
    const player = getEntry(state.players, userId);
    if (!held || !player) throw new Error(`${userId} has no position for the ${trade.trade} ${side} at ${tradeUndoTime(trade.at)} ET.`);
    const change = players.get(userId) ?? {
      position: { ...held, shares: { ...held.shares } }, delta: 0, fee: 0, balance: player.balance, trades: [],
    };
    const direction = trade.trade === "buy" ? 1 : -1;
    applyShares(change.position.shares, trade, -1);
    change.delta += direction * credits - redeemed + fee;
    change.fee += fee;
    change.trades.push(trade);
    players.set(userId, change);
  }
  const laterByPlayer = new Map<string, TradeRecord[]>();
  for (const trade of state.trades) {
    if (endAt === undefined || trade.marketId !== market.id || trade.undoId || trade.at <= endAt || !players.has(trade.userId)) continue;
    const laterTrades = laterByPlayer.get(trade.userId) ?? [];
    laterTrades.push(trade);
    laterByPlayer.set(trade.userId, laterTrades);
  }
  const conflicts: string[] = [];
  for (const [userId, change] of players) {
    change.balance += change.delta;
    change.position.netCredits += change.delta;
    const counts = [change.balance, change.delta, change.position.netCredits, ...Object.values(change.position.shares)];
    const problems = [];
    if (change.balance < 0) problems.push("a balance below zero");
    if (hasNegativeShares(change.position.shares)) problems.push("negative shares");
    if (counts.some(count => !Number.isSafeInteger(count))) problems.push("amounts outside the supported range");
    if (problems.length) {
      conflicts.push(`${userId} would have ${problems.join(" and ")} after undoing ${change.trades.map(tradeDescription).join(", ")}.`);
    }
    const laterTrades = laterByPlayer.get(userId)?.sort((left, right) => left.at.localeCompare(right.at));
    const blocked = laterTrades && laterTradeConflict(change.position.shares, laterTrades);
    if (blocked) conflicts.push(`${userId} would have too few shares for the later ${tradeDescription(blocked)}.`);
  }
  const outstanding = Object.fromEntries(Object.keys(market.outstanding).map(side => [side, 0]));
  for (const [userId, stored] of Object.entries(market.positions)) {
    const position = players.get(userId)?.position ?? stored;
    for (const side of Object.keys(outstanding)) outstanding[side] += position.shares[side];
  }
  if (market.choices) {
    try {
      assertChoiceLimit(market.choices.map(side => outstanding[side]), market.liquidity);
    } catch {
      conflicts.push("Undo would exceed this choice market's share spread limit.");
    }
  }
  return { market, trades, players, conflicts, outstanding };
}
