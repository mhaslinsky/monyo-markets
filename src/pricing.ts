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

function choiceCost(others: number[], liquidity: number) {
  const peak = Math.max(...others);
  const offset = logSumOffset(others, peak, liquidity);
  const softplus = (value: number) => Math.log1p(Math.exp(value));
  const guardedRound = (adjustment: number, scale: number, rounding: typeof Math.ceil) => {
    const uncertainty = Math.max(Number.MIN_VALUE, 32 * Number.EPSILON * scale);
    return rounding(adjustment + (rounding === Math.ceil ? uncertainty : -uncertainty));
  };
  return (start: number, end: number, rounding: typeof Math.ceil) => {
    const quantity = end - start;
    const startGap = (start - peak) / liquidity - offset;
    const endGap = (end - peak) / liquidity - offset;
    const fraction = -Math.expm1(-quantity / liquidity);
    if (endGap <= 0) {
      const cost = liquidity * Math.log1p(Math.exp(endGap) * fraction / (1 + Math.exp(startGap)));
      return guardedRound(cost, cost * (1 + Math.abs(endGap) + offset), rounding);
    }
    if (startGap >= 0) {
      const discount = liquidity * Math.log1p(Math.exp(-startGap) * fraction / (1 + Math.exp(-endGap)));
      return quantity + guardedRound(-discount, discount * (1 + startGap + offset), rounding);
    }
    const endTail = softplus(-endGap);
    const startTail = softplus(startGap);
    const scale = liquidity * (endTail * (1 + endGap) + startTail * (1 - startGap) + offset);
    return end - peak + guardedRound(liquidity * (endTail - startTail - offset), scale, rounding);
  };
}

function otherQuantities(outstanding: Record<string, number>, choice: string): number[] {
  return Object.keys(outstanding).filter((label) => label !== choice).map((label) => outstanding[label]);
}

export function choiceBuyFill(outstanding: Record<string, number>, choice: string, budget: number, liquidity: number) {
  const start = outstanding[choice];
  const cost = choiceCost(otherQuantities(outstanding, choice), liquidity);
  const charge = (quantity: number) => Math.max(1, Math.min(quantity, cost(start, start + quantity, Math.ceil)));
  let least = 0;
  let most = Number.MAX_SAFE_INTEGER - start;
  while (least < most) {
    const candidate = least + Math.ceil((most - least) / 2);
    if (charge(candidate) <= budget) least = candidate;
    else most = candidate - 1;
  }
  return { shares: least, credits: least === 0 ? 0 : charge(least) };
}

export function choiceSellProceeds(outstanding: Record<string, number>, choice: string, quantity: number, liquidity: number) {
  if (quantity === 0) return 0;
  const end = outstanding[choice];
  const cost = choiceCost(otherQuantities(outstanding, choice), liquidity);
  return Math.max(0, Math.min(quantity - 1, cost(end - quantity, end, Math.floor)));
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
