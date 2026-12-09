import { flaggedTradeWindow, TEAMING_FLAG_LIMIT } from "@monyo-markets/contract";
import type { State, TeamingFlag, TradeRecord } from "@monyo-markets/contract";

const windowMs = 60 * 60_000;
type Counterparty = TeamingFlag["counterparties"][number];
export type TeamingNotice =
  | { kind: "flag"; flag: TeamingFlag; activity: TradeRecord[] }
  | { kind: "update"; flag: TeamingFlag };

function saleCost(trades: TradeRecord[], sale: TradeRecord, sharesHeld: number) {
  const cutoff = Date.parse(sale.at) - windowMs;
  let retained = sharesHeld - sale.shares;
  let sharesToMatch = sale.shares;
  let paid = 0;
  let firstBuyIndex = -1;
  // With oldest shares sold first, the newest buys account for the shares still held.
  for (let index = trades.length - 1; index >= 0 && sharesToMatch > 0; index--) {
    const buy = trades[index];
    if (buy.userId !== sale.userId || buy.side !== sale.side || buy.trade !== "buy"
      || buy.at > sale.at || Date.parse(buy.at) < cutoff) continue;
    const retainedFromBuy = Math.min(retained, buy.shares);
    retained -= retainedFromBuy;
    const matched = Math.min(sharesToMatch, buy.shares - retainedFromBuy);
    if (matched === 0) continue;
    paid += buy.credits * (matched / buy.shares);
    sharesToMatch -= matched;
    firstBuyIndex = index;
  }
  return { firstBuyIndex, loss: paid - sale.credits };
}

function addTrade(player: Counterparty, trade: TradeRecord): Counterparty {
  return {
    userId: player.userId,
    paid: player.paid + (trade.trade === "buy" ? trade.credits : 0),
    received: player.received + (trade.trade === "sell" ? trade.credits : trade.redeemed ?? 0),
  };
}

function flagSale(state: State, sale: TradeRecord, id: string, sharesHeld: number): TeamingNotice | undefined {
  const marketTrades = state.trades.slice(0, -1).filter(trade => !trade.undoId && trade.marketId === sale.marketId);
  const { firstBuyIndex, loss } = saleCost(marketTrades, sale, sharesHeld);
  if (firstBuyIndex === -1 || loss < 200) return;
  const boughtAt = marketTrades[firstBuyIndex].at;
  const activity = marketTrades.slice(firstBuyIndex + 1).filter(trade =>
    trade.userId !== sale.userId && trade.at >= boughtAt && trade.at <= sale.at);
  if (!activity.length) return;

  const oppositeBuyers = new Set(activity.filter(trade => trade.trade === "buy" && trade.side !== sale.side)
    .map(trade => trade.userId));
  const totals = new Map<string, Counterparty>();
  for (const trade of activity) {
    if (!oppositeBuyers.has(trade.userId)) continue;
    const player = totals.get(trade.userId) ?? { userId: trade.userId, paid: 0, received: 0 };
    totals.set(trade.userId, addTrade(player, trade));
  }
  const candidates = [...totals.values()];
  const winners = candidates.filter(player => player.received > player.paid);
  const flag: TeamingFlag = {
    id, at: sale.at, boughtAt, relatedAt: sale.at, marketId: sale.marketId, sellerId: sale.userId, side: sale.side,
    loss: Math.round(loss), counterparties: winners.length ? winners : candidates,
    reviewerIds: [...new Set([...(state.admins ?? []), ...(state.moderators ?? [])])],
    ...(!winners.length && candidates.length ? { followRedemptions: true } : {}),
  };
  return { kind: "flag", flag, activity };
}

function updateCounterparty(flag: TeamingFlag, trade: TradeRecord): TeamingFlag {
  const elapsed = Date.parse(trade.at) - Date.parse(flag.at);
  if (flag.undoId || !flag.followRedemptions || flag.marketId !== trade.marketId || elapsed < 0 || elapsed > windowMs) return flag;
  const index = flag.counterparties.findIndex(player => player.userId === trade.userId);
  if (index === -1) return flag;
  const counterparties = flag.counterparties.slice();
  const player = addTrade(counterparties[index], trade);
  const relatedAt = trade.trade === "sell" || trade.redeemed ? trade.at : flag.relatedAt;
  if (player.received > player.paid) {
    const { followRedemptions, ...resolved } = flag;
    return { ...resolved, relatedAt, counterparties: [player] };
  }
  counterparties[index] = player;
  return { ...flag, relatedAt, counterparties };
}

export function checkTeaming(state: State, trade: TradeRecord, id: string, sharesHeld: number): TeamingNotice[] {
  const notices: TeamingNotice[] = [];
  const flags = (state.flags ?? []).map(flag => {
    const updated = updateCounterparty(flag, trade);
    if (flag.followRedemptions && !updated.followRedemptions) notices.push({ kind: "update", flag: updated });
    return updated;
  });
  const opened = trade.trade === "sell" ? flagSale(state, trade, id, sharesHeld) : undefined;
  if (opened) {
    flags.push(opened.flag);
    notices.push(opened);
  }
  if (flags.length) state.flags = flags.slice(-TEAMING_FLAG_LIMIT);
  return notices;
}


export function markUndoneFlags(state: State, marketId: string, trades: TradeRecord[], undoId: string): void {
  for (const flag of state.flags ?? []) {
    if (flag.marketId !== marketId || flag.undoId) continue;
    const { startAt, endAt } = flaggedTradeWindow(flag, state.trades);
    const trackedThrough = flag.followRedemptions ? new Date(Date.parse(flag.at) + windowMs).toISOString() : endAt;
    if (trades.some(trade => trade.at >= startAt && (
      (trade.userId === flag.sellerId && trade.side === flag.side && trade.at <= flag.at) ||
      (trade.at <= trackedThrough && flag.counterparties.some(player => player.userId === trade.userId))
    ))) flag.undoId = undoId;
  }
}
