import { getEntry } from "@monyo-markets/contract";
import type { State } from "@monyo-markets/contract";

export function hasAdminAccess(state: State, userId?: string) {
  return userId !== undefined && state.admins?.includes(userId) === true;
}

export function hasStaffAccess(state: State, userId?: string) {
  return hasAdminAccess(state, userId) || (userId !== undefined && state.moderators?.includes(userId) === true);
}

const moderatorAuditActions = new Set([
  "close", "resolve", "void", "exclude", "clearCreatorBetLock", "undoTrades", "settleNow", "setMarketNote",
  "createEvent", "updateEvent", "setMarketEvent",
]);

export function recentAdminAudit(state: State, isAdmin = true) {
  const entries = state.auditLog ?? [];
  return (isAdmin ? entries : entries.filter(entry => moderatorAuditActions.has(entry.action)
    && !getEntry(state.markets, entry.subject)?.deletedAt))
    .toSorted((left, right) => right.at.localeCompare(left.at)).slice(0, 30);
}
