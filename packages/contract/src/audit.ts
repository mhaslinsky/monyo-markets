export const AUDIT_LOG_LIMIT = 1_000;
export const AUDIT_REASON_LIMIT = 500;
export const deleteMarketPrompt = "Delete this market? Bets are refunded and it disappears for players.";
export const creatorFallbackReason = "No other admin or moderator";
type AuditValue = string | number | boolean | null | string[];
type AuditChange = { field: string[]; before: AuditValue; after: AuditValue };

export const ADMIN_ACTIONS = [
  "adjustBalance", "setAdmin", "setModerator", "close", "clearCreatorBetLock", "editMarket", "reopenMarket", "deleteMarket", "undoTrades", "settleNow", "undoBankruptcy", "resetPlayer",
  "setFeatureFlag",
] as const;
type AdminActionKind = typeof ADMIN_ACTIONS[number];

export const TASTE_AUDIT_ACTIONS = ["tasteRefusal", "tasteJudgeDown", "tasteJudgeRecovered"] as const;
export type TasteAuditAction = typeof TASTE_AUDIT_ACTIONS[number];

export type AuditSource = "slack" | "site";
export type AuditEntry = {
  adminId: string;
  action: AdminActionKind | TasteAuditAction | "resolve" | "void" | "exclude" | "setMarketNote" | "setAnnouncement" | "setPromos"
    | "createEvent" | "updateEvent" | "setMarketEvent";
  creatorConflictFallback?: true;
  bankruptPlayers?: string[];
  settlementTimeNotRecorded?: true;
  subject: string;
  changes: AuditChange[];
  payout?: { playersPaid: number; totalCreditsPaid: string };
  reason?: string;
  source: AuditSource;
  requestId?: string;
  at: string;
};

export type { AuditChange, AuditValue };

export type SitePlayerAction = { reason: string } & (
  | { kind: "undoBankruptcy" | "resetPlayer"; playerId: string }
  | { kind: "adjustBalance"; playerId: string; delta: number; expectedBalance: number }
  | { kind: "setAdmin" | "setModerator"; userId: string; enabled: boolean }
);
