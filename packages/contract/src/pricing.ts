export const DEFAULT_MARKET_LIQUIDITY = 1_000;

export type Side = "YES" | "NO";
export type Shares = Record<Side, number>;

export function opposite(side: Side): Side {
  return side === "YES" ? "NO" : "YES";
}

export function priceBasisPoints(gap: number, liquidity: number): number {
  const tail = Math.exp(-Math.abs(gap) / liquidity);
  const lowerPrice = Math.round(10_000 * tail / (1 + tail));
  return gap < 0 ? lowerPrice : 10_000 - lowerPrice;
}

export function parlayOpeningGap(legPrices: readonly number[], liquidity: number): number {
  const combined = legPrices.reduce((product, price) => product * (price / 10_000), 1);
  const probability = Math.max(0.01, Math.min(0.99, combined));
  const gap = Math.round(liquidity * Math.log(probability / (1 - probability)));
  const limit = Math.floor(liquidity * Math.log(99));
  const boundedGap = Math.max(-limit, Math.min(limit, gap));
  return boundedGap === 0 ? 0 : boundedGap;
}

export function pricingShares({ outstanding, openingGap = 0 }: {
  outstanding: Readonly<Record<string, number>>;
  openingGap?: number;
}): Shares {
  return {
    YES: outstanding.YES + Math.max(0, openingGap),
    NO: outstanding.NO + Math.max(0, -openingGap),
  };
}

function roundedCost(gap: number, quantity: number, liquidity: number, round: "up" | "down"): number {
  const end = gap + quantity;
  const rounding = round === "up" ? Math.ceil : Math.floor;
  let cost: number;

  // Subtract the LMSR costs in log-sum-exp form before rounding to credits.
  if (end <= 0) {
    const tail = Math.exp(end / liquidity);
    const change = tail * -Math.expm1(-quantity / liquidity);
    cost = rounding(liquidity * Math.log1p(change / (1 + Math.exp(gap / liquidity))));
  } else if (gap >= 0) {
    const tail = Math.exp(-gap / liquidity);
    const change = tail * -Math.expm1(-quantity / liquidity);
    const discount = liquidity * Math.log1p(change / (1 + Math.exp(-end / liquidity)));
    cost = quantity + rounding(-discount);
  } else {
    const adjustment = liquidity * (
      Math.log1p(Math.exp(-end / liquidity)) - Math.log1p(Math.exp(gap / liquidity))
    );
    const correction = adjustment === 0 ? Math.sign(-gap - end) * Number.MIN_VALUE : adjustment;
    cost = end + rounding(correction);
  }

  // A finite market always prices one share strictly between zero and one credit.
  return round === "up" ? Math.max(1, cost) : Math.min(quantity - 1, cost);
}

export function buyFill(outstanding: Shares, side: Side, budget: number, liquidity: number) {
  const gap = outstanding[side] - outstanding[opposite(side)];
  let least = 0;
  let most = Number.MAX_SAFE_INTEGER - outstanding[side];
  while (least < most) {
    const candidate = least + Math.ceil((most - least) / 2);
    if (roundedCost(gap, candidate, liquidity, "up") <= budget) {
      least = candidate;
    } else {
      most = candidate - 1;
    }
  }
  return { shares: least, credits: least === 0 ? 0 : roundedCost(gap, least, liquidity, "up") };
}

export function sellProceeds(outstanding: Shares, side: Side, quantity: number, liquidity: number): number {
  if (quantity === 0) return 0;
  const gap = outstanding[side] - quantity - outstanding[opposite(side)];
  return roundedCost(gap, quantity, liquidity, "down");
}

function logSumOffset(quantities: number[], peak: number, liquidity: number): number {
  const remaining = [...quantities];
  remaining.splice(remaining.indexOf(peak), 1);
  return Math.log1p(remaining.reduce((sum, count) => sum + Math.exp((count - peak) / liquidity), 0));
}

export function choicePriceBasisPoints(outstanding: Record<string, number>, choices: string[], liquidity: number) {
  const quantities = choices.map((label) => outstanding[label]);
  const peak = Math.max(...quantities);
  const logTotal = logSumOffset(quantities, peak, liquidity);
  const prices = quantities.map((count) => Math.round(10_000 * Math.exp((count - peak) / liquidity - logTotal)));
  prices[quantities.indexOf(peak)] += 10_000 - prices.reduce((sum, price) => sum + price, 0);
  return Object.fromEntries(choices.map((label, index) => [label, prices[index]]));
}

function choiceCost(quantities: number[], next: number[], liquidity: number): number {
  const startPeak = Math.max(...quantities);
  const endPeak = Math.max(...next);
  return endPeak - startPeak
    + liquidity * (logSumOffset(next, endPeak, liquidity) - logSumOffset(quantities, startPeak, liquidity));
}

export function assertChoiceLimit(quantities: number[], liquidity: number): void {
  if (Math.max(...quantities) - Math.min(...quantities) > 500 * liquidity) {
    throw new Error("This market is at its limit.");
  }
}

export function choiceBuyFill(outstanding: Record<string, number>, choice: string, budget: number, liquidity: number) {
  const start = outstanding[choice];
  const others = Object.keys(outstanding).filter((label) => label !== choice).map((label) => outstanding[label]);
  const quantities = [...others, start];
  const charge = (quantity: number) => Math.max(1, Math.min(quantity,
    Math.ceil(choiceCost(quantities, [...others, start + quantity], liquidity) + 1e-6)));
  let least = 0;
  const firstOverLimit = 500 * liquidity + 1 - (start - Math.min(...others));
  let most = Math.min(firstOverLimit, Number.MAX_SAFE_INTEGER - start);
  while (least < most) {
    const candidate = least + Math.ceil((most - least) / 2);
    if (charge(candidate) <= budget) least = candidate;
    else most = candidate - 1;
  }
  assertChoiceLimit([...others, start + least], liquidity);
  return { shares: least, credits: least === 0 ? 0 : charge(least) };
}

export function choiceSellProceeds(outstanding: Record<string, number>, choice: string, quantity: number, liquidity: number) {
  if (quantity === 0) return 0;
  const before = Object.values(outstanding);
  const after = Object.keys(outstanding).map((label) => outstanding[label] - (label === choice ? quantity : 0));
  return Math.max(0, Math.min(quantity - 1, Math.floor(choiceCost(after, before, liquidity) - 1e-6)));
}

export function choiceLiquidation(outstanding: Record<string, number>, held: Record<string, number>, liquidity: number) {
  const labels = Object.keys(outstanding);
  const sets = Math.min(...labels.map((label) => held[label]));
  const excess = labels.filter((label) => held[label] > sets);
  if (excess.length === 0) return sets;
  if (excess.length === 1) {
    return sets + choiceSellProceeds(outstanding, excess[0], held[excess[0]] - sets, liquidity);
  }
  const before = labels.map((label) => outstanding[label]);
  const after = labels.map((label) => outstanding[label] - (held[label] - sets));
  const beforePeak = Math.max(...before);
  const afterPeak = Math.max(...after);
  const proceeds = beforePeak - afterPeak
    + Math.floor(liquidity * (logSumOffset(before, beforePeak, liquidity) - logSumOffset(after, afterPeak, liquidity)));
  return sets + Math.max(0, Math.min(Math.max(...labels.map((label) => held[label] - sets)) - 1, proceeds));
}
