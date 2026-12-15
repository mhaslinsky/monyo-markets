import { economyKinds, economyLimit } from "./economy.ts";
import type { EconomyRecord } from "./economy.ts";
import { isDeepStrictEqual } from "node:util";
import { ADMIN_ACTIONS, AUDIT_LOG_LIMIT, AUDIT_REASON_LIMIT, TASTE_AUDIT_ACTIONS } from "./audit.ts";
import type { AuditEntry } from "./audit.ts";
import { isFeatureFlagName, isFeatureFlagValue } from "./feature-flags.ts";
import type { FeatureFlagName, FeatureFlagValue } from "./feature-flags.ts";
import { isMarketArt } from "./market-art.ts";
import type { MarketArt } from "./market-art.ts";
import { isAdminId } from "./player-id.ts";
import { isThemeOverride } from "./themes.ts";
import { isShopItemId, isShopPrice, isShopSlot, ownedItemLimit } from "./shop.ts";
import type { EquippedItems, ShopPurchase } from "./shop.ts";
import { isResultPushSubscription, resultPushDeviceLimit } from "./result-push.ts";
import type { ResultPushSubscription } from "./result-push.ts";

export { isAdminId };

export const schemaVersion = 1;
export const DEFAULT_BANKRUPTCY_THRESHOLD = 50;

export type JobDeclaration = "not-about-a-job" | "about-my-own-job";
export type MarketStatus = "open" | "closed" | "resolved" | "voided";
type Bankruptcy = {
  delta: number; priorCount: number; priorMonth: string | null; at: string; priorAt?: string; undone?: true;
};
type LeagueTrophy = { leagueId: string; leagueName: string; place: 1 | 2 | 3; awardedAt: string };
type EventBadge = { eventId: string; eventName: string; awardedAt: string };
export type Player = {
  notesSeen?: number;
  notifications?: { resultDms?: boolean; resultPush?: ResultPushSubscription[] };
  balance: number;
  allowancePeriodStart: number;
  bankruptcyCount: number;
  bankruptcyMonth: string | null;
  lastBankruptcy?: Bankruptcy;
  owned?: string[];
  equipped?: EquippedItems;
  trophies?: LeagueTrophy[];
  eventBadges?: EventBadge[];
};
type OutcomeCounts = Record<string, number>;
export type Position = {
  shares: OutcomeCounts; netCredits: number; costMicros?: Record<string, string>; costShares?: OutcomeCounts;
  tradeReversal?: number;
};
export type MarketLink = { readonly marketId: string; readonly outcome: string };
export type MarketNote = { text: string; at: string };
export type LeagueSnapshot = {
  rows: { userId: string; net: number; settledBets: number }[];
  markets: { id: string; winner: string; settledAt?: string }[];
  incomplete: boolean;
};
type SlackPost = { channel: string; ts: string };
type LeaguePodium = { leagueName: string; attemptedAt?: string; retryAt?: string; post?: SlackPost };
export type EventRecord = {
  id: string;
  kind: "event" | "league";
  name: string;
  description: string;
  startsAt: string;
  endsAt: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  scoreDays?: number;
  snapshot?: LeagueSnapshot;
  podium?: LeaguePodium;
};
export type Market = {
  kind?: "binary" | "choice";
  choices?: string[];
  art?: MarketArt;
  id: string;
  creatorId: string;
  excludedIds: string[];
  creatorWontBet?: true;
  question: string;
  criteria: string;
  note?: MarketNote;
  eventId?: string;
  jobDeclaration: JobDeclaration;
  createdAt: string;
  closeAt: string;
  decideAt?: string;
  readonly condition?: MarketLink;
  readonly legs?: readonly MarketLink[];
  readonly openingGap?: number;
  earlyClosed: boolean;
  settlement: ({ status: "resolved"; winner: string } | { status: "voided"; voidCause?: "condition" }) & { settledAt?: string } | null;
  lastReopenedSettlementAt?: string;
  deletedAt?: string;
  deletedBy?: string;
  deletionReason?: string;
  liquidity: number;
  outstanding: OutcomeCounts;
  post?: SlackPost;
  positions: Record<string, Position>;
};
export type MarketView = Omit<Market, "positions" | "earlyClosed" | "lastReopenedSettlementAt"> & {
  creatorHasBet?: true;
  status: MarketStatus;
  priceBasisPoints: OutcomeCounts;
};
export type Quote = {
  id: string;
  actorId: string;
  marketId: string;
  trade: "buy" | "sell";
  side: string;
  marketKind?: "choice";
  amount: number;
  shares: number;
  credits: number;
  redeemed?: number;
  fee?: number;
  expiresAt: number;
};
export type TradeRecord = {
  marketId: string;
  userId: string;
  trade: Quote["trade"];
  side: string;
  shares: number;
  credits: number;
  prices: OutcomeCounts;
  redeemed?: number;
  fee?: number;
  at: string;
  undoId?: string;
};
export type TeamingFlag = {
  id: string;
  at: string;
  boughtAt: string;
  relatedAt?: string;
  lastSaleAt?: string;
  undoId?: string;
  marketId: string;
  sellerId: string;
  side: string;
  loss: number;
  exactLoss?: number;
  counterparties: { userId: string; paid: number; received: number }[];
  reviewerIds?: string[];
  followRedemptions?: true;
};
export const TEAMING_FLAG_LIMIT = 1_000;
export type PositionView = Pick<Position, "shares" | "netCredits"> & { marketId: string; status: MarketStatus; choices?: string[] };
type ChoiceHolding = { question: string; choices: string[]; shares: OutcomeCounts };
export type BalanceView = Player & { choiceHoldings?: ChoiceHolding[] };
export type LeaderboardRow = { userId: string; equity: number; bankruptcyCount: number; choiceHoldings?: ChoiceHolding[] };

export type Results = {
  create: MarketView;
  post: MarketView;
  close: MarketView;
  clearCreatorBetLock: MarketView;
  resolve: MarketView;
  exclude: MarketView;
  setMarketNote: MarketView;
  createEvent: EventRecord;
  updateEvent: EventRecord;
  setMarketEvent: MarketView;
  setArt: MarketView;
  adjustBalance: Player;
  editMarket: MarketView;
  reopenMarket: MarketView;
  deleteMarket: MarketView;
  undoTrades: MarketView;
  settleNow: MarketView;
  undoBankruptcy: Player;
  resetPlayer: Player;
  setAdmin: string[];
  setModerator: string[];
  setFeatureFlag: FeatureFlagValue;
  void: MarketView;
  quote: Quote;
  confirm: { kind: "requoted"; quote: Quote } | { kind: "filled"; quote: Quote; balance: number };
  bankrupt: Player;
  shopBuy: ShopPurchase;
  equip: null;
  balance: BalanceView;
  positions: PositionView[];
  market: MarketView;
  markets: MarketView[];
  leaderboard: LeaderboardRow[];
  setTheme: null;
  setAnnouncement: null;
  setPromos: null;
  setResultDms: null;
  setResultPush: null;
};

type InteractionAction = Exclude<keyof Results, "setArt" | "setTheme" | "adjustBalance" | "setAdmin" | "setModerator" | "setFeatureFlag"
  | "editMarket" | "reopenMarket" | "deleteMarket" | "clearCreatorBetLock" | "undoTrades" | "settleNow" | "undoBankruptcy" | "resetPlayer" | "setAnnouncement" | "setPromos" | "equip"> | "createRefusal" | "sitePlayerAdmin";

type UnrecognizedAuditEntry = Pick<AuditEntry, "adminId" | "subject" | "at" | "source" | "requestId" | "reason">
  & { action: string };
type AuditLogEntry = AuditEntry | UnrecognizedAuditEntry;
type Announcement = { id: string; text: string; setAt: string; setBy: string };

export type State = {
  schemaVersion: typeof schemaVersion;
  admins?: string[];
  moderators?: string[];
  featureFlags?: Partial<Record<FeatureFlagName, FeatureFlagValue>>;
  botUserId?: string;
  revision?: number;
  auditLog?: AuditLogEntry[];
  players: Record<string, Player>;
  markets: Record<string, Market>;
  events?: Record<string, EventRecord>;
  eventBadgesBackfilled?: true;
  quotes: Record<string, { quote: Quote; shareGap: number | number[] }>;
  interactions: Record<string, { action: string; actorId?: unknown; result?: unknown; digest?: string; announcementFailed?: boolean }>;
  trades: TradeRecord[];
  flags?: TeamingFlag[];
  economy?: EconomyRecord[];
  economyLoggedWeek?: string;
  themeOverride?: string;
  announcement?: Announcement;
  promos?: PromoSlide[];
  dailyMarket?: { lastRunDate?: string; notedChannels: string[]; pending?: DailyPick; recentDaily?: RecentDaily[] };
};

export type CandidateDetails = {
  catalyst: { event: string; date: number }; category: string; estimatedPrior?: { yes: number; yesCase: string; noCase: string };
};
export type DailyCandidate = {
  question: string; criteria: string; marketKind: "binary" | "choice"; choices?: string[]; closeAt: number; decideAt: number;
  details?: CandidateDetails;
};

function isCandidateDetails(value: unknown): value is CandidateDetails {
  if (!isRecord(value) || !isRecord(value.catalyst)) return false;
  const { catalyst, estimatedPrior } = value;
  if (typeof catalyst.event !== "string" || !Number.isFinite(catalyst.date) || typeof value.category !== "string") return false;
  return estimatedPrior === undefined || isRecord(estimatedPrior) && typeof estimatedPrior.yes === "number" && estimatedPrior.yes >= 0 && estimatedPrior.yes <= 1
    && typeof estimatedPrior.yesCase === "string" && typeof estimatedPrior.noCase === "string";
}
export type DailyPick = { date: string; pickerId: string; candidates: DailyCandidate[]; channel?: string; ts?: string };
export type RecentDaily = { question: string; category?: string; date: string };
export const RECENT_DAILY_LIMIT = 7;

function isRecentDailyList(value: unknown): value is RecentDaily[] {
  return Array.isArray(value) && value.length <= RECENT_DAILY_LIMIT && value.every((entry) => isRecord(entry)
    && typeof entry.question === "string" && typeof entry.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entry.date)
    && (entry.category === undefined || typeof entry.category === "string"));
}

function isDailyCandidate(value: unknown): value is DailyCandidate {
  return isRecord(value) && typeof value.question === "string" && typeof value.criteria === "string"
    && (value.marketKind === "binary" ? value.choices === undefined : value.marketKind === "choice" && isChoiceList(value.choices))
    && Number.isFinite(value.closeAt) && Number.isFinite(value.decideAt)
    && (value.details === undefined || isCandidateDetails(value.details));
}

function isDailyPick(value: unknown): value is DailyPick {
  return isRecord(value) && typeof value.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.date)
    && typeof value.pickerId === "string" && Array.isArray(value.candidates) && value.candidates.length > 0
    && value.candidates.every(isDailyCandidate)
    && (value.channel === undefined || typeof value.channel === "string") && (value.ts === undefined || typeof value.ts === "string");
}

export function emptyState(): State {
  return { schemaVersion, revision: 0, players: {}, markets: {}, quotes: {}, interactions: {}, trades: [] };
}

export const TRADE_LIMIT = 5_000;

export function appendTrade(state: State, trade: TradeRecord): void {
  state.trades.push(trade);
  const overflow = state.trades.length - TRADE_LIMIT;
  if (overflow > 0) state.trades.splice(0, overflow);
}

export function getEntry<TValue>(entries: Record<string, TValue>, key: string): TValue | undefined {
  return Object.hasOwn(entries, key) ? entries[key] : undefined;
}

export function putEntry<TValue>(entries: Record<string, TValue>, key: string, value: TValue): void {
  Object.defineProperty(entries, key, { value, enumerable: true, configurable: true, writable: true });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type Validator = (value: unknown) => boolean;

function isInteger(value: unknown, minimum = Number.MIN_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum;
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

export type PromoSlide = { kicker: string; headline: string; line: string };

export const PROMO_LIMIT = 5;
export const PROMO_TEXT_LIMITS = { kicker: 24, headline: 40, line: 80 } as const;

export function isPromoSlide(value: unknown): value is PromoSlide {
  return isRecord(value) && Object.entries(PROMO_TEXT_LIMITS).every(([field, limit]) => {
    const text = value[field];
    return isText(text) && text === text.trim() && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text)
      && Array.from(text).length <= limit;
  });
}

export function isPromoList(value: unknown): value is PromoSlide[] {
  return Array.isArray(value) && value.length <= PROMO_LIMIT && Array.from(value).every(isPromoSlide);
}

export const ANNOUNCEMENT_TEXT_LIMIT = 200;

export function isAnnouncementText(value: unknown): value is string {
  return isText(value) && value === value.trim() && Array.from(value).length <= ANNOUNCEMENT_TEXT_LIMIT;
}

export function isAnnouncementId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
}

function isAnnouncement(value: unknown): value is Announcement {
  return isRecord(value) && isAnnouncementId(value.id) && isAnnouncementText(value.text)
    && isUtcDate(value.setAt) && isAdminId(value.setBy);
}

export function isUtcDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}

function isAuditValue(value: unknown): boolean {
  return value === null || typeof value === "boolean" || typeof value === "string" || isInteger(value)
    || (Array.isArray(value) && value.every((item) => typeof item === "string"));
}

const adminAuditKinds = new Set<string>(ADMIN_ACTIONS);
const moderationAuditKinds = new Set([
  "resolve", "void", "exclude", "setMarketNote",
  "createEvent", "updateEvent", "setMarketEvent",
]);
const slackAuditKinds = new Set(["setAnnouncement", "setPromos", ...TASTE_AUDIT_ACTIONS]);
const reservedAuditKinds = new Set([...adminAuditKinds, ...moderationAuditKinds, ...slackAuditKinds].map((kind) => kind.toLowerCase()));

export function isKnownAuditEntry(entry: AuditLogEntry): entry is AuditEntry {
  return adminAuditKinds.has(entry.action) || moderationAuditKinds.has(entry.action) || slackAuditKinds.has(entry.action);
}

function isAuditEntry(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const { action, adminId, subject, source, reason, requestId, at, changes, payout, bankruptPlayers, settlementTimeNotRecorded } = value;
  if (typeof action !== "string" || !/^[a-z][A-Za-z]*$/.test(action)) return false;
  const requiresReason = adminAuditKinds.has(action);
  const slackOnly = slackAuditKinds.has(action);
  const known = requiresReason || slackOnly || moderationAuditKinds.has(action);
  if (!known && reservedAuditKinds.has(action.toLowerCase())) return false;
  if (source !== "slack" && (source !== "site" || slackOnly)) return false;
  if (requiresReason || reason !== undefined) {
    if (!isText(reason) || reason !== reason.trim() || reason.length > AUDIT_REASON_LIMIT) return false;
  }
  return isAdminId(adminId) && isText(subject) && isUtcDate(at)
    && ((!requiresReason && requestId === undefined) || isText(requestId))
    && (!known || payout === undefined || ((action === "resolve" || action === "void" || action === "deleteMarket" || action === "settleNow") && isRecord(payout)
      && isInteger(payout.playersPaid, 0) && typeof payout.totalCreditsPaid === "string"
      && /^(0|[1-9][0-9]*)$/.test(payout.totalCreditsPaid)))
    && (value.creatorConflictFallback === undefined || (value.creatorConflictFallback === true
      && (action === "close" || action === "resolve" || action === "void" || action === "deleteMarket")))
    && (!known || bankruptPlayers === undefined || (action === "reopenMarket"
      && Array.isArray(bankruptPlayers) && bankruptPlayers.every(isText)))
    && (!known || settlementTimeNotRecorded === undefined
      || (action === "reopenMarket" && settlementTimeNotRecorded === true))
    && Array.isArray(changes) && changes.length > 0 && changes.every((change: unknown) =>
      isRecord(change) && Array.isArray(change.field) && change.field.length > 0
      && change.field.every((part: unknown) => typeof part === "string")
      && isAuditValue(change.before) && isAuditValue(change.after)
      && !isDeepStrictEqual(change.before, change.after));
}

function isSide(value: unknown): boolean {
  return value === "YES" || value === "NO";
}

function isStatus(value: unknown): boolean {
  return value === "open" || value === "closed" || value === "resolved" || value === "voided";
}

function isChoiceLabel(value: unknown): value is string {
  return isText(value) && value === value.trim() && value.length <= 40;
}

export function isChoiceList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length >= 2 && value.length <= 10
    && Array.from(value).every(isChoiceLabel) && new Set(value).size === value.length;
}

export function isMarketLink(value: unknown): value is MarketLink {
  return isRecord(value) && Object.keys(value).length === 2
    && Object.hasOwn(value, "marketId") && isText(value.marketId)
    && Object.hasOwn(value, "outcome") && isChoiceLabel(value.outcome);
}

export function isParlayLegs(value: unknown): value is readonly MarketLink[] {
  return Array.isArray(value) && value.length >= 2 && value.length <= 4
    && Array.from(value).every(isMarketLink)
    && new Set(value.map(leg => leg.marketId)).size === value.length;
}

function isShares(value: unknown, choices: string[] | undefined): boolean {
  if (!isRecord(value)) return false;
  if (!choices) return isInteger(value.YES, 0) && isInteger(value.NO, 0);
  return Object.keys(value).length === choices.length
    && choices.every((label) => isInteger(getEntry(value, label), 0));
}

function isPlayer(value: unknown): boolean {
  return isRecord(value) && isInteger(value.balance) && isInteger(value.allowancePeriodStart)
    && isInteger(value.bankruptcyCount, 0) && (value.bankruptcyMonth === null || isText(value.bankruptcyMonth))
    && (value.lastBankruptcy === undefined || isBankruptcy(value.lastBankruptcy))
    && (value.notesSeen === undefined || isInteger(value.notesSeen, 1))
    && (value.trophies === undefined || (Array.isArray(value.trophies) && value.trophies.every(isLeagueTrophy)
      && new Set(value.trophies.map(trophy => trophy.leagueId)).size === value.trophies.length))
    && (value.eventBadges === undefined || (Array.isArray(value.eventBadges) && value.eventBadges.every(isEventBadge)
      && new Set(value.eventBadges.map(badge => badge.eventId)).size === value.eventBadges.length))
    && (value.notifications === undefined || (isRecord(value.notifications)
      && (value.notifications.resultDms === undefined || typeof value.notifications.resultDms === "boolean")
      && (value.notifications.resultPush === undefined || (Array.isArray(value.notifications.resultPush)
        && value.notifications.resultPush.length <= resultPushDeviceLimit
        && value.notifications.resultPush.every(isResultPushSubscription)
        && new Set(value.notifications.resultPush.map(subscription => subscription.endpoint)).size === value.notifications.resultPush.length))))
    && (value.owned === undefined || (Array.isArray(value.owned) && value.owned.length <= ownedItemLimit
      && value.owned.every(isShopItemId) && new Set(value.owned).size === value.owned.length))
    && (value.equipped === undefined || (isRecord(value.equipped)
      && Object.entries(value.equipped).every(([slot, id]) => isShopSlot(slot) && isShopItemId(id))));
}

function isLeagueTrophy(value: unknown): value is LeagueTrophy {
  return isRecord(value) && isMarketId(value.leagueId) && isEventName(value.leagueName)
    && (value.place === 1 || value.place === 2 || value.place === 3) && isUtcDate(value.awardedAt);
}

function isEventBadge(value: unknown): value is EventBadge {
  return isRecord(value) && isMarketId(value.eventId) && isEventName(value.eventName) && isUtcDate(value.awardedAt);
}

function isBankruptcy(value: unknown): boolean {
  return isRecord(value) && isInteger(value.delta) && isInteger(value.priorCount, 0)
    && (value.priorMonth === null || isText(value.priorMonth)) && isUtcDate(value.at)
    && (value.priorAt === undefined || isUtcDate(value.priorAt)) && (value.undone === undefined || value.undone === true);
}

function isPosition(value: unknown, choices: string[] | undefined): value is Record<string, unknown> {
  if (!isRecord(value) || !isShares(value.shares, choices) || !isInteger(value.netCredits)) return false;
  if (value.tradeReversal !== undefined && !isInteger(value.tradeReversal)) return false;
  const { costMicros, costShares } = value;
  if (costShares !== undefined && !isShares(costShares, choices)) return false;
  const sides = choices ?? ["YES", "NO"];
  return costMicros === undefined || (isRecord(costMicros) && Object.keys(costMicros).length === sides.length
    && sides.every(side => {
      const cost = getEntry(costMicros, side);
      return typeof cost === "string" && /^(0|[1-9]\d*)$/.test(cost);
    }));
}

function isPositionView(value: unknown): boolean {
  return isRecord(value) && (value.choices === undefined || isChoiceList(value.choices))
    && isPosition(value, value.choices) && isText(value.marketId) && isStatus(value.status);
}

function isSettlement(value: unknown, labels: string[] | undefined, hasCondition: boolean): boolean {
  if (value === null) return true;
  if (!isRecord(value)) return false;
  if (value.settledAt !== undefined && !isUtcDate(value.settledAt)) return false;
  if (value.status === "voided") return !Object.hasOwn(value, "voidCause") || (hasCondition && value.voidCause === "condition");
  return value.status === "resolved" && !Object.hasOwn(value, "voidCause")
    && (labels ? typeof value.winner === "string" && labels.includes(value.winner) : isSide(value.winner));
}

export const MARKET_NOTE_LIMIT = 140;

function isSingleLine(value: unknown): value is string {
  return typeof value === "string" && value === value.trim() && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value);
}

export function isMarketNoteText(value: unknown): value is string {
  return isSingleLine(value) && value.length > 0 && value.length <= MARKET_NOTE_LIMIT;
}

function isMarketNote(value: unknown): value is MarketNote {
  return isRecord(value) && Object.keys(value).length === 2 && Object.hasOwn(value, "text")
    && Object.hasOwn(value, "at") && isMarketNoteText(value.text) && isUtcDate(value.at);
}

export function isMarketId(id: unknown): id is string {
  return typeof id === "string" && id.length === 36
    && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
}

export const EVENT_NAME_LIMIT = 60;
export const EVENT_DESCRIPTION_LIMIT = 280;

function isEventResult(value: unknown): value is { id: string } {
  return isRecord(value) && isMarketId(value.id);
}

export function isScoreDays(value: unknown): value is number {
  return isInteger(value, 14) && value <= 28;
}

function isEventName(value: unknown): value is string {
  return isSingleLine(value) && value.length > 0 && Array.from(value).length <= EVENT_NAME_LIMIT;
}

function isLeagueSnapshot(value: unknown): value is LeagueSnapshot {
  return isRecord(value) && typeof value.incomplete === "boolean"
    && Array.isArray(value.rows) && Array.from(value.rows).every(row => isRecord(row)
      && isText(row.userId) && isInteger(row.net) && isInteger(row.settledBets, 1))
    && Array.isArray(value.markets) && Array.from(value.markets).every(market => isRecord(market)
      && isMarketId(market.id) && isText(market.winner) && (market.settledAt === undefined || isUtcDate(market.settledAt)));
}

function isSlackPost(value: unknown): value is SlackPost {
  return isRecord(value) && isText(value.channel) && isText(value.ts);
}

function isLeaguePodium(value: unknown): value is LeaguePodium {
  return isRecord(value) && isEventName(value.leagueName)
    && (value.attemptedAt === undefined ? value.post === undefined && (value.retryAt === undefined || isUtcDate(value.retryAt))
      : isUtcDate(value.attemptedAt) && value.retryAt === undefined && (value.post === undefined || isSlackPost(value.post)));
}

export function isEventRecord(value: unknown): value is EventRecord {
  if (!isRecord(value)) return false;
  const { id, kind, name, description, startsAt, endsAt, createdBy, createdAt, updatedAt } = value;
  return isMarketId(id)
    && (kind === "event" || kind === "league")
    && (value.scoreDays === undefined || (kind === "league" && isScoreDays(value.scoreDays)))
    && (value.snapshot === undefined || (kind === "league" && isLeagueSnapshot(value.snapshot)))
    && (value.podium === undefined || (value.snapshot !== undefined && isLeaguePodium(value.podium)))
    && isEventName(name)
    && isSingleLine(description) && Array.from(description).length <= EVENT_DESCRIPTION_LIMIT
    && isAdminId(createdBy) && isUtcDate(createdAt) && isUtcDate(updatedAt)
    && isUtcDate(startsAt) && isUtcDate(endsAt) && !isEventEnded({ endsAt }, Date.parse(startsAt));
}

export function isEventEnded(event: Pick<EventRecord, "endsAt">, now: number): boolean {
  return now >= Date.parse(event.endsAt);
}

function isMarketFields(value: unknown): value is Record<string, unknown> & { choices?: string[] } {
  if (!isRecord(value)) return false;
  const { kind, choices } = value;
  if (kind === "choice" ? !isChoiceList(choices) : (kind !== undefined && kind !== "binary") || choices !== undefined) {
    return false;
  }
  const labels = isChoiceList(choices) ? choices : undefined;
  if (Object.hasOwn(value, "art") && !isMarketArt(value.art)) delete value.art;
  if (Object.hasOwn(value, "eventId") && !isMarketId(value.eventId)) delete value.eventId;
  if (!Object.hasOwn(value, "excludedIds")) value.excludedIds = [];
  return isText(value.id) && isText(value.creatorId) && isText(value.question) && isText(value.criteria)
    && isExcludedIds(value.excludedIds)
    && (!Object.hasOwn(value, "note") || isMarketNote(value.note))
    && (!Object.hasOwn(value, "condition") || isMarketLink(value.condition))
    && (!Object.hasOwn(value, "legs") || (isParlayLegs(value.legs) && !Object.hasOwn(value, "condition") && choices === undefined))
    && (!Object.hasOwn(value, "openingGap") || (isParlayLegs(value.legs) && choices === undefined && isInteger(value.openingGap)))
    && (value.creatorWontBet === undefined || value.creatorWontBet === true)
    && (value.jobDeclaration === "not-about-a-job" || value.jobDeclaration === "about-my-own-job")
    && isUtcDate(value.createdAt) && isUtcDate(value.closeAt) && isInteger(value.liquidity, 1) && isShares(value.outstanding, labels)
    && (value.decideAt === undefined || isUtcDate(value.decideAt))
    && (value.deletedAt === undefined ? value.deletedBy === undefined && value.deletionReason === undefined
      : isUtcDate(value.deletedAt) && isText(value.deletedBy) && isRecord(value.settlement) && value.settlement.status === "voided"
        && (value.deletionReason === undefined || (isText(value.deletionReason) && value.deletionReason.length <= AUDIT_REASON_LIMIT)))
    && (value.post === undefined || isSlackPost(value.post))
    && isSettlement(value.settlement, labels, Object.hasOwn(value, "condition"));
}

export function canViewPlayerProfile(id: string, players: State["players"], members: ReadonlySet<string>) {
  return isAdminId(id) && (Boolean(getEntry(players, id)) || members.has(id));
}

export function isAdminIds(value: unknown): value is string[] {
  return Array.isArray(value) && Array.from(value).every(isAdminId) && new Set(value).size === value.length;
}

export function isExcludedIds(value: unknown): value is string[] {
  return Array.isArray(value) && Array.from(value).every(isText);
}

function isMarket(value: unknown, players: unknown): boolean {
  if (!isRecord(players)) return false;
  return isMarketFields(value) && typeof value.earlyClosed === "boolean"
    && (value.lastReopenedSettlementAt === undefined || isUtcDate(value.lastReopenedSettlementAt))
    && isRecord(value.positions) && Object.entries(value.positions).every(([ownerId, position]) =>
      Object.hasOwn(players, ownerId) && isPosition(position, value.choices));
}

function isMarketView(value: unknown): boolean {
  return isMarketFields(value) && (value.creatorHasBet === undefined || value.creatorHasBet === true) && isStatus(value.status) && isShares(value.priceBasisPoints, value.choices);
}

export function isValidRedemption(redeemed: unknown, trade: unknown, binary: boolean): boolean {
  return redeemed === undefined || (trade === "buy" && binary && isInteger(redeemed, 1));
}

export function isValidBuyFee(fee: unknown, trade: unknown): boolean {
  return fee === undefined || (trade === "buy" && isInteger(fee, 1));
}

function isQuote(value: unknown): value is Quote {
  return isRecord(value) && isText(value.id) && isText(value.actorId) && isText(value.marketId)
    && (value.trade === "buy" || value.trade === "sell")
    && (value.marketKind === "choice" ? isChoiceLabel(value.side) : value.marketKind === undefined && isSide(value.side))
    && isInteger(value.amount, 1) && isInteger(value.shares, 1) && isInteger(value.credits, 0)
    && isValidRedemption(value.redeemed, value.trade, value.marketKind === undefined)
    && isValidBuyFee(value.fee, value.trade)
    && isInteger(value.expiresAt);
}

function isPendingQuote(value: unknown): boolean {
  if (!isRecord(value) || !isQuote(value.quote)) return false;
  return value.quote.marketKind === "choice"
    ? Array.isArray(value.shareGap) && value.shareGap.length >= 2 && value.shareGap.length <= 10
      && value.shareGap.every((count) => isInteger(count))
    : isInteger(value.shareGap);
}

function isConfirmation(value: unknown): boolean {
  return isRecord(value) && isQuote(value.quote)
    && (value.kind === "requoted" || (value.kind === "filled" && isInteger(value.balance)));
}

function isChoiceHoldings(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.every((holding) =>
    isRecord(holding) && isText(holding.question) && isChoiceList(holding.choices) && isShares(holding.shares, holding.choices)));
}

function isLeaderboardRow(value: unknown): boolean {
  return isRecord(value) && isText(value.userId) && isInteger(value.equity)
    && isInteger(value.bankruptcyCount, 0) && isChoiceHoldings(value.choiceHoldings);
}

const resultValidators = {
  create: isMarketView,
  createRefusal: isText,
  sitePlayerAdmin: (value) => value === null,
  setResultDms: (value) => value === null,
  setResultPush: (value) => value === null,
  post: isMarketView,
  close: isMarketView,
  resolve: isMarketView,
  exclude: isMarketView,
  setMarketNote: isMarketView,
  createEvent: isEventResult,
  updateEvent: isEventResult,
  setMarketEvent: isMarketView,
  void: isMarketView,
  quote: isQuote,
  confirm: isConfirmation,
  bankrupt: isPlayer,
  shopBuy: (value) => isRecord(value) && isShopItemId(value.itemId) && isShopPrice(value.price) && isInteger(value.balance, 0),
  balance: (value) => isRecord(value) && isPlayer(value) && isChoiceHoldings(value.choiceHoldings),
  market: isMarketView,
  markets: (value) => Array.isArray(value) && value.every(isMarketView),
  positions: (value) => Array.isArray(value) && value.every(isPositionView),
  leaderboard: (value) => Array.isArray(value) && value.every(isLeaderboardRow),
} satisfies Record<InteractionAction, Validator>;

const reservedInteractionActions = new Set(
  [...Object.keys(resultValidators), ...ADMIN_ACTIONS, "setArt", "setTheme", "setAnnouncement", "setPromos", "equip"].map((action) => action.toLowerCase()),
);

export function isKnownInteractionAction(action: string): action is InteractionAction {
  return Object.hasOwn(resultValidators, action);
}

function validateInteractions(entries: unknown): void {
  const invalid = "Invalid state field: interactions";
  if (!isRecord(entries)) throw new Error(invalid);
  let unknown = 0;
  for (const entry of Object.values(entries)) {
    if (!isRecord(entry) || !isText(entry.action)) throw new Error(invalid);
    if ((entry.action === "sitePlayerAdmin" || entry.action === "shopBuy") &&
        (typeof entry.digest !== "string" || !/^[0-9a-f]{64}$/.test(entry.digest))) throw new Error(invalid);
    if ((entry.action === "create" || entry.action === "createRefusal") &&
        ((entry.digest !== undefined && (typeof entry.digest !== "string" || !/^[0-9a-f]{64}$/.test(entry.digest))) ||
          (entry.announcementFailed !== undefined && typeof entry.announcementFailed !== "boolean"))) throw new Error(invalid);
    if (!isKnownInteractionAction(entry.action)) {
      if (!/^[a-z][A-Za-z]*$/.test(entry.action) || reservedInteractionActions.has(entry.action.toLowerCase())) {
        throw new Error(invalid);
      }
      unknown++;
    } else if (!isText(entry.actorId) || !resultValidators[entry.action](entry.result)) {
      throw new Error(invalid);
    }
  }
  if (unknown > 0) console.warn(`Retained ${unknown} interaction entries with unknown actions`);
}

function isTrade(value: unknown, markets: Record<string, Market>): boolean {
  if (!isRecord(value) || !isRecord(value.prices) || !isChoiceLabel(value.side)) return false;
  const labels = Object.keys(value.prices);
  const prices = Object.values(value.prices);
  if (!isChoiceList(labels) || !labels.includes(value.side) || !prices.every((price) => isInteger(price, 0))) {
    return false;
  }
  return isText(value.marketId) && isText(value.userId)
    && (value.trade === "buy" || value.trade === "sell")
    && isInteger(value.shares, 1) && isInteger(value.credits, 0) && isUtcDate(value.at)
    && (value.undoId === undefined || isText(value.undoId))
    && isValidBuyFee(value.fee, value.trade)
    && isValidRedemption(value.redeemed, value.trade, labels.length === 2 && labels.includes("YES") && labels.includes("NO") &&
      getEntry(markets, value.marketId)?.choices === undefined)
    && prices.reduce((total, price) => total + price, 0) === 10_000;
}

function isEconomyRecord(value: unknown): boolean {
  return isRecord(value) && isUtcDate(value.at) && economyKinds.some(kind => kind === value.kind)
    && (value.fee === undefined || (value.kind === "buy" && value.fee === true))
    && isInteger(value.amount) && value.amount !== 0 && isText(value.userId)
    && (!Object.hasOwn(value, "marketId") || isText(value.marketId))
    && (!Object.hasOwn(value, "itemId") || isShopItemId(value.itemId));
}

function isTeamingFlag(value: unknown): boolean {
  return isRecord(value) && isText(value.id) && isText(value.marketId) && isText(value.sellerId)
    && isText(value.side) && isUtcDate(value.at) && isUtcDate(value.boughtAt) && isInteger(value.loss, 200)
    && (value.relatedAt === undefined || isUtcDate(value.relatedAt))
    && (value.lastSaleAt === undefined || isUtcDate(value.lastSaleAt))
    && (value.exactLoss === undefined || (typeof value.exactLoss === "number" && Math.round(value.exactLoss) === value.loss))
    && (value.undoId === undefined || isText(value.undoId))
    && (!Object.hasOwn(value, "followRedemptions") || value.followRedemptions === true)
    && (!Object.hasOwn(value, "reviewerIds") || isAdminIds(value.reviewerIds))
    && Array.isArray(value.counterparties) && value.counterparties.every(entry =>
      isRecord(entry) && isText(entry.userId) && isInteger(entry.paid, 0) && isInteger(entry.received, 0));
}

const stateValidators = {
  players: isPlayer,
  markets: isMarket,
  quotes: isPendingQuote,
} satisfies Record<Exclude<keyof State, "schemaVersion" | "trades" | "revision" | "auditLog" | "admins"
  | "flags" | "economy" | "economyLoggedWeek" | "moderators" | "botUserId" | "themeOverride" | "announcement" | "promos" | "dailyMarket" | "interactions"
  | "events" | "eventBadgesBackfilled" | "featureFlags">,
  (value: unknown, players: unknown) => boolean>;

export function parseState(bytes: Buffer): State {
  const state: unknown = JSON.parse(bytes.toString("utf8"));
  if (!isRecord(state) || state.schemaVersion !== schemaVersion) {
    throw new Error("Unknown state schema version");
  }
  for (const [field, validate] of Object.entries(stateValidators)) {
    const entries = state[field];
    if (!isRecord(entries) || !Object.values(entries).every((entry) => validate(entry, state.players))) {
      throw new Error(`Invalid state field: ${field}`);
    }
  }
  if (Object.hasOwn(state, "events") && (!isRecord(state.events) || !Object.values(state.events).every(isEventRecord))) {
    throw new Error("Invalid state field: events");
  }
  if (Object.hasOwn(state, "eventBadgesBackfilled") && state.eventBadgesBackfilled !== true) {
    throw new Error("Invalid state field: eventBadgesBackfilled");
  }
  if (Object.hasOwn(state, "featureFlags") && (!isRecord(state.featureFlags)
    || !Object.entries(state.featureFlags).every(([name, value]) => isFeatureFlagName(name) && isFeatureFlagValue(value)))) {
    throw new Error("Invalid state field: featureFlags");
  }
  const { events, markets } = state as State;
  for (const market of Object.values(markets)) {
    if (events && market.eventId && getEntry(events, market.eventId)?.kind === "league") delete market.eventId;
  }
  validateInteractions(state.interactions);
  if (Object.hasOwn(state, "admins") && !isAdminIds(state.admins)) {
    throw new Error("Invalid state field: admins");
  }
  if (Object.hasOwn(state, "moderators") && !isAdminIds(state.moderators)) {
    console.warn("Ignoring invalid state field: moderators");
    delete state.moderators;
  }
  if (Object.hasOwn(state, "botUserId") && !isAdminId(state.botUserId)) {
    console.warn("Ignoring invalid state field: botUserId");
    delete state.botUserId;
  }
  if (!Object.hasOwn(state, "revision")) state.revision = 0;
  if (!isInteger(state.revision, 0)) throw new Error("Invalid state field: revision");
  if (Object.hasOwn(state, "flags") && (!Array.isArray(state.flags)
    || state.flags.length > TEAMING_FLAG_LIMIT || !state.flags.every(isTeamingFlag))) {
    throw new Error("Invalid state field: flags");
  }
  if (Object.hasOwn(state, "economy") && (!Array.isArray(state.economy)
    || !state.economy.every(isEconomyRecord)
    || (state.economy.length > economyLimit && state.economy.some(record => record.kind !== "shop")))) {
    throw new Error("Invalid state field: economy");
  }
  if (Object.hasOwn(state, "economyLoggedWeek") && !isUtcDate(state.economyLoggedWeek)) {
    throw new Error("Invalid state field: economyLoggedWeek");
  }
  if (Object.hasOwn(state, "auditLog") && (!Array.isArray(state.auditLog)
    || state.auditLog.length > AUDIT_LOG_LIMIT || !state.auditLog.every(isAuditEntry))) {
    throw new Error("Invalid state field: auditLog");
  }
  if (!Object.hasOwn(state, "trades")) state.trades = [];
  if (!Array.isArray(state.trades) || !state.trades.every((trade) => isTrade(trade, state.markets as State["markets"]))) {
    throw new Error("Invalid state field: trades");
  }
  if (Object.hasOwn(state, "themeOverride") && !isThemeOverride(state.themeOverride)) {
    console.warn("Ignoring invalid state field: themeOverride");
    delete state.themeOverride;
  }
  if (Object.hasOwn(state, "announcement") && !isAnnouncement(state.announcement)) {
    console.warn("Ignoring invalid state field: announcement");
    delete state.announcement;
  }
  if (Object.hasOwn(state, "promos") && !isPromoList(state.promos)) {
    console.warn("Ignoring invalid state field: promos");
    delete state.promos;
  }
  const daily = state.dailyMarket;
  if (Object.hasOwn(state, "dailyMarket") && (!isRecord(daily)
    || (Object.hasOwn(daily, "lastRunDate") && (typeof daily.lastRunDate !== "string"
      || !/^\d{4}-\d{2}-\d{2}$/.test(daily.lastRunDate)))
    || !Array.isArray(daily.notedChannels)
    || !daily.notedChannels.every((channel) => typeof channel === "string" && /^C[A-Z0-9]+$/.test(channel)))) {
    console.warn("Ignoring invalid state field: dailyMarket");
    delete state.dailyMarket;
  } else if (isRecord(daily)) {
    if (Object.hasOwn(daily, "pending") && !isDailyPick(daily.pending)) {
      console.warn("Ignoring invalid state field: dailyMarket.pending");
      delete daily.pending;
    }
    if (Object.hasOwn(daily, "recentDaily") && !isRecentDailyList(daily.recentDaily)) {
      console.warn("Ignoring invalid state field: dailyMarket.recentDaily");
      delete daily.recentDaily;
    }
  }
  return state as State;
}

export function isResolvedSettlement(value: unknown): value is Extract<Market["settlement"], { status: "resolved" }> {
  return isRecord(value) && value.status === "resolved" && isChoiceLabel(value.winner)
    && (value.settledAt === undefined || isUtcDate(value.settledAt))
    && Object.keys(value).every(key => key === "status" || key === "winner" || key === "settledAt");
}
