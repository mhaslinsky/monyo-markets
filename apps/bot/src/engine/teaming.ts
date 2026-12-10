import { flaggedTradeWindow, TEAMING_FLAG_LIMIT } from "@monyo-markets/contract";
import type { Position, State, TeamingFlag, TradeRecord } from "@monyo-markets/contract";

const windowMs = 60 * 60_000;
const lossWindowMs = 24 * windowMs;
type Counterparty = TeamingFlag["counterparties"][number];
export type TeamingNotice =
  | { kind: "flag"; flag: TeamingFlag; activity: TradeRecord[] }
  | { kind: "update"; flag: TeamingFlag };

function saleCost(trades: TradeRecord[], saleIndex: number, sharesHeld: number) {
  const sale = trades[saleIndex];
  let retained = sharesHeld - sale.shares;
  let sharesToMatch = sale.shares;
  let paid = 0;
  let firstBuyIndex = -1;
  let lastBuyIndex = -1;
  for (let index = saleIndex - 1; index >= 0 && sharesToMatch > 0; index--) {
    const buy = trades[index];
    if (buy.userId !== sale.userId || buy.side !== sale.side || buy.trade !== "buy") continue;
    const retainedFromBuy = Math.min(retained, buy.shares);
    retained -= retainedFromBuy;
    const matched = Math.min(sharesToMatch, buy.shares - retainedFromBuy);
    if (matched === 0) continue;
    paid += buy.credits * (matched / buy.shares);
    sharesToMatch -= matched;
    firstBuyIndex = index;
    if (lastBuyIndex === -1) lastBuyIndex = index;
  }
  return { firstBuyIndex, lastBuyIndex, loss: paid - sale.credits };
}

function qualifyingLoss(trades: TradeRecord[], saleIndex: number, sharesHeld: number) {
  const cost = saleCost(trades, saleIndex, sharesHeld);
  const sale = trades[saleIndex];
  const between = cost.loss > 0
    ? trades.slice(cost.firstBuyIndex + 1, saleIndex).filter(fill => fill.userId !== sale.userId) : [];
  if (between.length) return { ...cost, between };
}

function addTrade(player: Counterparty, trade: TradeRecord): Counterparty {
  return {
    userId: player.userId,
    paid: player.paid + (trade.trade === "buy" ? trade.credits : 0),
    received: player.received + (trade.trade === "sell" ? trade.credits : trade.redeemed ?? 0),
  };
}

function sellBackLosses(trades: TradeRecord[], sellerId: string, afterSale: Position["shares"]) {
  const holdings = { ...afterSale };
  const oppositeBuyers = new Set<string>();
  let loss = 0;
  let earliestBuy = trades.length;
  let latestSaleQualified = false;
  // Recover holdings at each sale so a later purchase cannot supply its cost.
  for (let index = trades.length - 1; index >= 0; index--) {
    const trade = trades[index];
    if (trade.userId !== sellerId) continue;
    if (trade.redeemed) {
      holdings.YES += trade.redeemed;
      holdings.NO += trade.redeemed;
    }
    if (trade.trade === "buy") {
      holdings[trade.side] -= trade.shares;
      continue;
    }
    holdings[trade.side] += trade.shares;
    const cost = qualifyingLoss(trades, index, holdings[trade.side]);
    if (!cost) continue;
    if (index === trades.length - 1) latestSaleQualified = true;
    loss += cost.loss;
    earliestBuy = Math.min(earliestBuy, cost.firstBuyIndex);
    for (const fill of cost.between) {
      if (fill.trade === "buy" && fill.side !== trade.side) oppositeBuyers.add(fill.userId);
    }
  }
  return { loss, earliestBuy, oppositeBuyers, latestSaleQualified };
}

function flagSale(state: State, sale: TradeRecord, id: string, shares: Position["shares"], flags: TeamingFlag[]): TeamingNotice | undefined {
  const cutoff = Date.parse(sale.at) - lossWindowMs;
  const openIndex = flags.findIndex(flag => !flag.undoId && flag.sellerId === sale.userId
    && flag.marketId === sale.marketId && Date.parse(flag.at) > cutoff);
  const marketTrades = state.trades.filter(trade => !trade.undoId && trade.marketId === sale.marketId
    && Date.parse(trade.at) >= cutoff && trade.at <= sale.at);
  if (openIndex !== -1) {
    const flag = flags[openIndex];
    const held = shares[sale.side] + sale.shares + (sale.redeemed ?? 0);
    const cost = qualifyingLoss(marketTrades, marketTrades.length - 1, held);
    if (cost && marketTrades[cost.firstBuyIndex].at >= flag.boughtAt
      && marketTrades[cost.lastBuyIndex].at <= (flag.lastSaleAt ?? flag.at)) {
      const exactLoss = (flag.exactLoss ?? flag.loss) + cost.loss;
      flags[openIndex] = { ...flag, relatedAt: sale.at, lastSaleAt: sale.at, loss: Math.round(exactLoss), exactLoss };
    }
    return;
  }
  const { loss, earliestBuy, oppositeBuyers, latestSaleQualified } = sellBackLosses(marketTrades, sale.userId, shares);
  const boughtAt = marketTrades[earliestBuy]?.at;
  if (!latestSaleQualified || !boughtAt || loss < 200) return;
  const activity = marketTrades.slice(earliestBuy + 1, -1).filter(trade => trade.userId !== sale.userId);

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
    loss: Math.round(loss), exactLoss: loss, counterparties: winners.length ? winners : candidates,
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

export function checkTeaming(state: State, trade: TradeRecord, id: string, shares: Position["shares"]): TeamingNotice[] {
  const notices: TeamingNotice[] = [];
  const flags = (state.flags ?? []).map(flag => {
    const updated = updateCounterparty(flag, trade);
    if (flag.followRedemptions && !updated.followRedemptions) notices.push({ kind: "update", flag: updated });
    return updated;
  });
  const opened = trade.trade === "sell" ? flagSale(state, trade, id, shares, flags) : undefined;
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
    const followThrough = new Date(Date.parse(flag.at) + windowMs).toISOString();
    const trackedThrough = flag.followRedemptions && followThrough > endAt ? followThrough : endAt;
    if (trades.some(trade => trade.at >= startAt && (
      (trade.userId === flag.sellerId && trade.side === flag.side && trade.at <= endAt) ||
      (trade.at <= trackedThrough && flag.counterparties.some(player => player.userId === trade.userId))
    ))) flag.undoId = undoId;
  }
}
