import { choiceLiquidation, choicePriceBasisPoints, sellProceeds } from "./pricing.ts";
import type { Shares } from "./pricing.ts";
import { getEntry } from "./state.ts";
import type { Market, Position, State, TradeRecord } from "./state.ts";

type Fill = Pick<TradeRecord, "trade" | "side" | "shares" | "credits" | "redeemed">;
const microsPerCredit = 1_000_000n;

export function applyFillCost(position: Position, fill: Fill): void {
  const cost = position.costMicros ??= Object.fromEntries(Object.keys(position.shares).map(side => [side, "0"]));
  const held = position.shares[fill.side];
  const existing = BigInt(cost[fill.side]);
  if (fill.trade === "sell") {
    cost[fill.side] = remainingCost(existing, fill.shares, held);
    return;
  }
  cost[fill.side] = String(existing + BigInt(fill.credits) * microsPerCredit);
  if (fill.redeemed) {
    for (const side of ["YES", "NO"]) {
      const totalShares = position.shares[side] + (side === fill.side ? fill.shares : 0);
      cost[side] = remainingCost(BigInt(cost[side]), fill.redeemed, totalShares);
    }
  }
}

function remainingCost(cost: bigint, removed: number, held: number): string {
  // Keep fractional credits so small sales still reduce the cost of the remaining position.
  return String(cost - cost * BigInt(removed) / BigInt(held));
}

function binaryLiquidationCost(market: Market, shares: Position["shares"]) {
  const pairsPerSide = BigInt(Math.min(shares.YES, shares.NO)) * microsPerCredit / 2n;
  const side = shares.YES >= shares.NO ? "YES" : "NO";
  const excess = BigInt(sellProceeds(market.outstanding as Shares, side, Math.abs(shares.YES - shares.NO), market.liquidity))
    * microsPerCredit;
  return { YES: String(pairsPerSide + (side === "YES" ? excess : 0n)),
    NO: String(pairsPerSide + (side === "NO" ? excess : 0n)) };
}

function liquidationCost(market: Market, shares: Position["shares"]): NonNullable<Position["costMicros"]> {
  if (!market.choices) return binaryLiquidationCost(market, shares);
  const { choices, outstanding, liquidity } = market;
  const value = BigInt(choiceLiquidation(outstanding, shares, liquidity)) * microsPerCredit;
  const prices = choicePriceBasisPoints(outstanding, choices, liquidity);
  const priceWeights = choices.map(side => BigInt(shares[side]) * BigInt(prices[side]));
  const weights = priceWeights.some(weight => weight > 0n) ? priceWeights : choices.map(side => BigInt(shares[side]));
  const total = weights.reduce((sum, weight) => sum + weight, 0n);
  let weightThroughSide = 0n;
  let assigned = 0n;
  return Object.fromEntries(choices.map((side, index) => {
    weightThroughSide += weights[index];
    const costThroughSide = total === 0n ? 0n : value * weightThroughSide / total;
    const cost = costThroughSide - assigned;
    assigned = costThroughSide;
    return [side, String(cost)];
  }));
}

function currentCost(position: Position) {
  const { costMicros, costShares, shares } = position;
  // An older bot can update shares without updating their stored cost.
  if (costMicros && costShares && Object.keys(costMicros).every(side => costShares[side] === shares[side])) return costMicros;
}

export function openPositionCostMicros(market: Market, position: Position): bigint {
  const cost = currentCost(position) ?? liquidationCost(market, position.shares);
  return Object.values(cost).reduce((total, credits) => total + BigInt(credits), 0n);
}

export function roundCostCredits(costMicros: bigint): bigint {
  return (costMicros + microsPerCredit / 2n) / microsPerCredit;
}

function replayCost(market: Market, position: Position, trades: TradeRecord[]) {
  const sides = market.choices ?? ["YES", "NO"];
  const replay: Position = { shares: Object.fromEntries(sides.map(side => [side, 0])), netCredits: 0 };
  let netCredits = 0n;
  for (const fill of trades) {
    const held = getEntry(replay.shares, fill.side);
    const redeemed = fill.redeemed ?? 0;
    if (held === undefined || (fill.trade === "sell" && fill.shares > held)) return;
    if (redeemed > 0 && ["YES", "NO"].some(side =>
      replay.shares[side] + (side === fill.side ? fill.shares : 0) < redeemed)) return;
    applyFillCost(replay, fill);
    const direction = fill.trade === "buy" ? 1 : -1;
    replay.shares[fill.side] += direction * fill.shares;
    if (redeemed > 0) {
      replay.shares.YES -= redeemed;
      replay.shares.NO -= redeemed;
    }
    netCredits += BigInt(redeemed) - BigInt(direction) * BigInt(fill.credits);
  }
  const payout = market.settlement?.status === "resolved" ? position.shares[market.settlement.winner] : 0;
  if (netCredits + BigInt(payout) === BigInt(position.netCredits)
    && sides.every(side => replay.shares[side] === position.shares[side])) return replay.costMicros;
}

export function seedPositionCosts(state: State) {
  const counts = { history: 0, liquidation: 0 };
  const needsCost = Object.values(state.markets).flatMap(market =>
    Object.entries(market.positions).filter(([, position]) =>
      !currentCost(position) && (position.costMicros || Object.values(position.shares).some(shares => shares > 0)))
      .map(([userId, position]) => ({ market, userId, position })));
  if (needsCost.length === 0) return counts;

  const tradesByMarket = new Map<string, Map<string, TradeRecord[]>>();
  for (const fill of state.trades) {
    if (fill.undoId) continue;
    const marketTrades = tradesByMarket.get(fill.marketId) ?? new Map<string, TradeRecord[]>();
    tradesByMarket.set(fill.marketId, marketTrades);
    const playerTrades = marketTrades.get(fill.userId) ?? [];
    marketTrades.set(fill.userId, playerTrades);
    playerTrades.push(fill);
  }
  for (const { market, userId, position } of needsCost) {
    const trades = tradesByMarket.get(market.id)?.get(userId);
    const recovered = trades && replayCost(market, position, trades);
    position.costMicros = recovered ?? liquidationCost(market, position.shares);
    position.costShares = { ...position.shares };
    counts[recovered ? "history" : "liquidation"]++;
  }
  return counts;
}
