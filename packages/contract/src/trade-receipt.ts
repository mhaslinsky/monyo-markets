import type { Quote } from "./state.ts";

const number = new Intl.NumberFormat("en-US");

function creditCount(count: number): string {
  return `${number.format(count)} ${Math.abs(count) === 1 ? "credit" : "credits"}`;
}

export function redemptionLines({ redeemed, credits }: Pick<Quote, "redeemed" | "credits">): string[] {
  if (redeemed === undefined) return [];
  const pairs = number.format(redeemed);
  const net = redeemed - credits;
  return [
    `${pairs} YES + ${pairs} NO cancel for ${creditCount(redeemed)} back`,
    `Net: ${net > 0 ? "+" : ""}${creditCount(net)}`,
  ];
}
