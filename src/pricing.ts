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
