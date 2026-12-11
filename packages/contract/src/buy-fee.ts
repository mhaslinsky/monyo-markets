const basisPointsPerUnit = 10_000n;

export const DEFAULT_BUY_FEE_BASIS_POINTS = 200;

export function buyFee(credits: number, basisPoints: number): number {
  if (credits <= 0 || basisPoints === 0) return 0;
  return Number((BigInt(credits) * BigInt(basisPoints) + basisPointsPerUnit - 1n) / basisPointsPerUnit);
}

export function buyBudget(balance: number, basisPoints: number): number {
  if (basisPoints === 0) return balance;
  return Number(BigInt(balance) * basisPointsPerUnit / (basisPointsPerUnit + BigInt(basisPoints)));
}
