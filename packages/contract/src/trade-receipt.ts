import type { Quote } from "./state.ts";

const number = new Intl.NumberFormat("en-US");

function creditCount(count: number): string {
  return `${number.format(count)} ${Math.abs(count) === 1 ? "credit" : "credits"}`;
}

type Receipt = Pick<Quote, "redeemed" | "credits" | "fee">;

export function tradeTotal({ credits, fee = 0 }: Receipt): number {
  return credits + fee;
}

export function redemptionLines(receipt: Receipt): string[] {
  const { redeemed } = receipt;
  if (redeemed === undefined) return [];
  const pairs = number.format(redeemed);
  const net = redeemed - tradeTotal(receipt);
  return [
    `${pairs} YES + ${pairs} NO cancel for ${creditCount(redeemed)} back`,
    `Net: ${net > 0 ? "+" : ""}${creditCount(net)}`,
  ];
}

export function tradeReceiptLines(receipt: Receipt): string[] {
  const feeLines = receipt.fee ? [
    `Share cost: ${creditCount(receipt.credits)}`,
    `Fee: ${creditCount(receipt.fee)}`,
    `Total: ${creditCount(tradeTotal(receipt))}`,
  ] : [];
  return [...feeLines, ...redemptionLines(receipt)];
}
