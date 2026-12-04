import { isDeepStrictEqual } from "node:util";
import type { Market, State } from "./state.ts";

export const AUDIT_LOG_LIMIT = 1_000;
export const AUDIT_REASON_LIMIT = 500;

type AuditValue = string | number | boolean | null | string[];
type AuditFields = { [field: string]: AuditValue | AuditFields };
type AuditChange = { field: string[]; before: AuditValue; after: AuditValue };

export type AuditSource = "slack" | "site";
export type AuditEntry = {
  adminId: string;
  action: "adjustBalance" | "setAdmin" | "resolve" | "void" | "exclude";
  subject: string;
  changes: AuditChange[];
  reason?: string;
  source: AuditSource;
  requestId?: string;
  at: string;
};

function nested(value: AuditValue | AuditFields): value is AuditFields {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function diff(before: AuditFields, after: AuditFields, prefix: string[] = []): AuditChange[] {
  const fields = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...fields].flatMap((key): AuditChange[] => {
    const previous = Object.hasOwn(before, key) ? before[key] : null;
    const next = Object.hasOwn(after, key) ? after[key] : null;
    const field = [...prefix, key];
    if (nested(previous) || nested(next)) {
      return diff(nested(previous) ? previous : {}, nested(next) ? next : {}, field);
    }
    return isDeepStrictEqual(previous, next) ? [] : [{ field, before: previous, after: next }];
  });
}

export function auditMarketFields(state: State, market: Market, includeHoldings: boolean): AuditFields {
  if (!includeHoldings) return { excludedIds: market.excludedIds };
  const labels = market.choices ?? ["YES", "NO"];
  const shares = (counts: Record<string, number>) => Object.fromEntries(labels.map((label) => [label, counts[label]]));
  const settlement = market.settlement;
  return {
    settlement: {
      status: settlement?.status ?? null,
      winner: settlement?.status === "resolved" ? settlement.winner : null,
      settledAt: settlement?.settledAt ?? null,
    },
    outstanding: shares(market.outstanding),
    positions: Object.fromEntries(Object.entries(market.positions).map(([id, position]) =>
      [id, { shares: shares(position.shares), netCredits: position.netCredits }])),
    balances: Object.fromEntries(Object.keys(market.positions).map((id) => [id, state.players[id].balance])),
  };
}

export function appendAudit(
  state: State, entry: Omit<AuditEntry, "changes">, before: AuditFields, after: AuditFields,
): void {
  const log = state.auditLog ??= [];
  log.unshift({ ...entry, changes: diff(before, after) });
  if (log.length > AUDIT_LOG_LIMIT) log.length = AUDIT_LOG_LIMIT;
}
