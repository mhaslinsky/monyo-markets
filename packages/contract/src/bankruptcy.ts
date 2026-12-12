import { DEFAULT_BANKRUPTCY_THRESHOLD, getEntry } from "./state.ts";
import type { Player, State } from "./state.ts";
import { shopSpendWindowMs } from "./shop.ts";
import { isUnsettled } from "./views.ts";

export const DEFAULT_ALLOWANCE_AMOUNT = 100;
export const DEFAULT_ALLOWANCE_CEILING = 2_000;
export const DEFAULT_ALLOWANCE_PERIOD = "weekly";
export const DEFAULT_BANKRUPTCY_RESET = 500;
export type AllowancePeriod = "weekly" | "monthly" | "quarterly";

export function allowanceGrant(balance: number, amount: number, ceiling: number): number {
  return Math.min(amount, Math.max(0, ceiling - balance));
}

export function dueAllowanceGrant(player: Pick<Player, "balance" | "allowancePeriodStart">, periodStart: number,
  amount = DEFAULT_ALLOWANCE_AMOUNT, ceiling = DEFAULT_ALLOWANCE_CEILING): number | undefined {
  if (player.allowancePeriodStart < periodStart) return allowanceGrant(player.balance, amount, ceiling);
}

const easternMonth = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit",
});

export function allowancePeriodStart(now: number, period: AllowancePeriod): number {
  const date = new Date(now);
  date.setUTCHours(0, 0, 0, 0);
  if (period === "weekly") {
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  } else {
    date.setUTCDate(1);
    if (period === "quarterly") date.setUTCMonth(date.getUTCMonth() - date.getUTCMonth() % 3);
  }
  return date.getTime();
}

export function bankruptcyEligibility(
  state: State, actorId: string, player: Player | undefined, now: number, threshold = DEFAULT_BANKRUPTCY_THRESHOLD,
) {
  if (!player || player.balance >= threshold) return { reason: "Balance is above the bankruptcy limit" };
  let recentSpend = 0n;
  for (const record of state.economy ?? []) {
    if (record.kind !== "shop" || record.userId !== actorId) continue;
    const at = Date.parse(record.at);
    if (at > now - shopSpendWindowMs && at <= now) recentSpend -= BigInt(record.amount);
  }
  if (recentSpend < 0n) recentSpend = 0n;
  if (BigInt(player.balance) + recentSpend >= BigInt(threshold)) {
    return { reason: "Recent shop spending counts toward the bankruptcy limit" };
  }
  for (const market of Object.values(state.markets).filter(isUnsettled)) {
    const position = getEntry(market.positions, actorId);
    const outcomes = market.choices ?? ["YES", "NO"];
    if (position && outcomes.some(label => position.shares[label] > 0)) {
      return { reason: "Bankruptcy requires no unsettled positions" };
    }
  }
  const parts = easternMonth.formatToParts(now);
  const period = `${parts.find(part => part.type === "year")?.value}-${parts.find(part => part.type === "month")?.value}`;
  if (player.bankruptcyMonth && player.bankruptcyMonth >= period) {
    return { reason: "Bankruptcy already used this month" };
  }
  return { period };
}
