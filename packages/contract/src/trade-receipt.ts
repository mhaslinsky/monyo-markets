import { number } from "./lobby.ts";
import type { Quote } from "./state.ts";

export function redemptionLines({ redeemed, credits }: Quote): string[] {
  if (redeemed === undefined) return [];
  const pairs = number.format(redeemed);
  const net = redeemed - credits;
  return [
    `${pairs} YES + ${pairs} NO cancel for ${pairs} credits`,
    `Net: ${net > 0 ? "+" : ""}${number.format(net)} credits`,
  ];
}
