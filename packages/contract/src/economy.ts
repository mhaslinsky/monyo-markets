import type { State } from "./state.ts";

export const economyKinds = ["signup", "allowance", "bankruptcy", "admin", "buy", "sell", "payout", "refund"] as const;
export type EconomyKind = typeof economyKinds[number];
export type EconomyRecord = { at: string; kind: EconomyKind; amount: number; userId: string; marketId?: string; undoId?: string };

export const economyLimit = 20_000;
export const economyWeekMs = 7 * 86_400_000;

export function appendEconomy(state: State, record: EconomyRecord): void {
  if (record.amount === 0 && !record.undoId) return;
  const records = state.economy ??= [];
  records.push(record);
  // Keep the newest 20,000 changes to bound snapshot size.
  if (records.length > economyLimit) records.splice(0, records.length - economyLimit);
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
    byKind: new Map<EconomyKind, { created: bigint; destroyed: bigint }>(),
  }));
  for (const { at, kind, amount } of state.economy ?? []) {
    const index = Math.floor((latest + economyWeekMs - 1 - Date.parse(at)) / economyWeekMs);
    const week = weeks[index];
    if (!week) continue;
    const totals = week.byKind.get(kind) ?? { created: 0n, destroyed: 0n };
    const field = amount > 0 ? "created" : "destroyed";
    totals[field] += BigInt(amount);
    week[field] += BigInt(amount);
    week.byKind.set(kind, totals);
  }
  return weeks;
}
