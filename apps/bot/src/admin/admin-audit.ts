import { isDeepStrictEqual } from "node:util";
import { AUDIT_LOG_LIMIT } from "@monyo-markets/contract";
import type { AuditChange, AuditEntry, AuditValue, Market, State } from "@monyo-markets/contract";

type AuditFields = { [field: string]: AuditValue | AuditFields };

function nested(value: AuditValue | AuditFields): value is AuditFields {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function diff(before: AuditFields, after: AuditFields, prefix: string[] = []): AuditChange[] {
  return Object.entries(before).flatMap(([key, previous]): AuditChange[] => {
    const next = after[key];
    const field = [...prefix, key];
    if (nested(previous) && nested(next)) return diff(previous, next, field);
    if (nested(previous) || nested(next)) throw new Error("Audit fields changed shape");
    return isDeepStrictEqual(previous, next) ? [] : [{ field, before: previous, after: next }];
  });
}

export function auditMarketFields(market: Market, settlementAction: boolean): AuditFields {
  if (!settlementAction) return { excludedIds: market.excludedIds };
  const labels = market.choices ?? ["YES", "NO"];
  const settlement = market.settlement;
  return {
    settlement: {
      status: settlement?.status ?? null,
      winner: settlement?.status === "resolved" ? settlement.winner : null,
      settledAt: settlement?.settledAt ?? null,
    },
    outstanding: Object.fromEntries(labels.map((label) => [label, market.outstanding[label]])),
  };
}

export function summarizePayout(market: Market, winner?: string): NonNullable<AuditEntry["payout"]> {
  let playersPaid = 0;
  let totalCreditsPaid = 0n;
  for (const position of Object.values(market.positions)) {
    const credits = winner === undefined ? -position.netCredits : position.shares[winner];
    if (credits > 0) {
      playersPaid++;
      totalCreditsPaid += BigInt(credits);
    }
  }
  return { playersPaid, totalCreditsPaid: String(totalCreditsPaid) };
}

export function appendAudit(
  state: State, entry: Omit<AuditEntry, "changes">, before: AuditFields, after: AuditFields,
): void {
  const changes = diff(before, after);
  if (!changes.length) return;
  const log = state.auditLog ??= [];
  log.unshift({ ...entry, changes });
  while (log.length > AUDIT_LOG_LIMIT) {
    const oldestTasteEntry = log.findLastIndex((item) => item.adminId === "UTASTEJUDGE");
    if (oldestTasteEntry === -1) log.length = AUDIT_LOG_LIMIT;
    else log.splice(oldestTasteEntry, 1);
  }
}
