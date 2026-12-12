import type { State } from "./state.ts";
import { shopSpendWindowMs } from "./shop.ts";

export const economyKinds = ["signup", "allowance", "bankruptcy", "admin", "buy", "sell", "payout", "refund", "shop"] as const;
export type EconomyKind = typeof economyKinds[number];
export type EconomyRecord = {
  at: string;
  kind: EconomyKind;
  amount: number;
  userId: string;
  marketId?: string;
  itemId?: string;
  fee?: true;
};

export const economyReportKinds = [...economyKinds, "fee"] as const;
type EconomyReportKind = typeof economyReportKinds[number];

export const economyLimit = 20_000;
export const economyWeekMs = 7 * 86_400_000;

export function appendEconomy(state: State, record: EconomyRecord): void {
  if (record.amount === 0) return;
  const records = state.economy ??= [];
  records.push(record);
  if (records.length <= economyLimit) return;
  const cutoff = Date.parse(record.at) - shopSpendWindowMs;
  // Trading volume must not shorten the bankruptcy lookback for shop spending.
  let overflow = records.length - economyLimit;
  state.economy = records.filter(entry => {
    if (overflow === 0 || (entry.kind === "shop" && Date.parse(entry.at) > cutoff)) return true;
    overflow--;
    return false;
  });
}

export function economyWeekStart(now: number): number {
  const date = new Date(now);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.getTime();
}

export function creditSupply(state: State): bigint {
  return Object.values(state.players).reduce((sum, player) => sum + BigInt(player.balance), 0n);
}

export function economyWeeks(state: State, latest: number, count: number) {
  const weeks = Array.from({ length: count }, (_, index) => ({
    start: latest - index * economyWeekMs,
    created: 0n,
    destroyed: 0n,
    parlayMinting: 0n,
    settledParlays: 0,
    byKind: new Map<EconomyReportKind, { created: bigint; destroyed: bigint }>(),
  }));
  for (const { at, kind, amount, fee } of state.economy ?? []) {
    const index = Math.floor((latest + economyWeekMs - 1 - Date.parse(at)) / economyWeekMs);
    const week = weeks[index];
    if (!week) continue;
    const reportKind = fee ? "fee" : kind;
    const totals = week.byKind.get(reportKind) ?? { created: 0n, destroyed: 0n };
    const field = amount > 0 ? "created" : "destroyed";
    totals[field] += BigInt(amount);
    week[field] += BigInt(amount);
    week.byKind.set(reportKind, totals);
  }
  for (const { deletedAt, legs, positions, settlement } of Object.values(state.markets)) {
    if (deletedAt || !legs || !settlement?.settledAt) continue;
    const week = weeks[(latest - economyWeekStart(Date.parse(settlement.settledAt))) / economyWeekMs];
    if (!week) continue;
    week.settledParlays++;
    if (settlement.status === "resolved") {
      for (const { netCredits } of Object.values(positions)) {
        week.parlayMinting += BigInt(netCredits);
      }
    }
  }
  return weeks;
}
