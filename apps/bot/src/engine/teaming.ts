import { TEAMING_FLAG_LIMIT } from "@monyo-markets/contract";
import type { State, TeamingFlag, TradeRecord } from "@monyo-markets/contract";

const windowMs = 60 * 60_000;

function totals(trades: TradeRecord[], sellerId: string, side: string) {
  const players = new Map<string, { userId: string; paid: number; received: number; boughtOpposite: boolean }>();
  for (const trade of trades) {
    if (trade.userId === sellerId) continue;
    const player = players.get(trade.userId) ?? { userId: trade.userId, paid: 0, received: 0, boughtOpposite: false };
    if (trade.trade === "buy") {
      player.paid += trade.credits;
      player.boughtOpposite ||= trade.side !== side;
    }
    player.received += trade.trade === "sell" ? trade.credits : trade.redeemed ?? 0;
    players.set(trade.userId, player);
  }
  return [...players.values()];
}

function flagSale(state: State, sale: TradeRecord, id: string) {
  const cutoff = Date.parse(sale.at) - windowMs;
  const recent = state.trades.slice(0, -1).filter(trade => trade.marketId === sale.marketId
    && trade.at <= sale.at && Date.parse(trade.at) >= cutoff);
  const buys = recent.filter(trade => trade.userId === sale.userId && trade.trade === "buy" && trade.side === sale.side);
  const firstBuy = buys[0];
  if (!firstBuy) return;
  const shares = buys.reduce((sum, buy) => sum + buy.shares, 0);
  const paid = buys.reduce((sum, buy) => sum + buy.credits, 0);
  const loss = paid * (Math.min(sale.shares, shares) / shares) - sale.credits;
  if (loss < 200) return;

  const participants = totals(recent.slice(recent.indexOf(firstBuy) + 1), sale.userId, sale.side);
  if (!participants.length) return;
  const winners = participants.filter(player => player.received > player.paid);
  const candidates = winners.length ? winners : participants.filter(player => player.boughtOpposite);
  const counterparties = candidates.map(({ userId, paid, received }) => ({ userId, paid, received }));
  const flag: TeamingFlag = { id, at: sale.at, boughtAt: firstBuy.at, marketId: sale.marketId, sellerId: sale.userId,
    side: sale.side, loss: Math.round(loss), counterparties,
    ...(!winners.length && candidates.length ? { followRedemptions: true } : {}) };
  const flags = state.flags ??= [];
  flags.push(flag);
  if (flags.length > TEAMING_FLAG_LIMIT) flags.splice(0, flags.length - TEAMING_FLAG_LIMIT);
}

export function checkTeaming(state: State, trade: TradeRecord, id: string) {
  if (trade.trade === "sell") {
    flagSale(state, trade, id);
    return;
  }
  if (!trade.redeemed) return;
  for (const flag of state.flags ?? []) {
    if (!flag.followRedemptions || flag.marketId !== trade.marketId || trade.userId === flag.sellerId
      || trade.at < flag.at || Date.parse(trade.at) - Date.parse(flag.boughtAt) > windowMs) continue;
    const activity = state.trades.filter(entry => entry.marketId === flag.marketId && entry.at >= flag.boughtAt);
    const saleIndex = activity.findLastIndex(entry => entry.at === flag.at && entry.userId === flag.sellerId
      && entry.side === flag.side && entry.trade === "sell");
    if (saleIndex === -1) continue;
    const candidates = new Set(totals(activity.slice(0, saleIndex), flag.sellerId, flag.side)
      .filter(player => player.boughtOpposite).map(player => player.userId));
    if (!candidates.has(trade.userId)) continue;
    const winners = totals(activity.filter(entry => candidates.has(entry.userId)), flag.sellerId, flag.side)
      .filter(player => player.received > player.paid);
    if (winners.length) flag.counterparties = winners.map(({ userId, paid, received }) => ({ userId, paid, received }));
  }
}
