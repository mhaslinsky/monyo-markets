import type { State } from "@monyo-markets/contract";

export function hasAdminAccess(state: State, userId?: string) {
  return userId !== undefined && state.admins?.includes(userId) === true;
}

export function recentAdminAudit(state: State) {
  return (state.auditLog ?? []).toSorted((left, right) => right.at.localeCompare(left.at)).slice(0, 30);
}
