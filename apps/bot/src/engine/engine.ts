import { randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  activeMarketDependents, activeTheme, allowancePeriodStart, ANNOUNCEMENT_TEXT_LIMIT, appendEconomy, appendTrade,
  AUDIT_REASON_LIMIT, bankruptcyEligibility, buyBudget, buyFee, canSeeCosmetics, creatorFallbackReason, creditSupply, DEFAULT_ALLOWANCE_AMOUNT, DEFAULT_ALLOWANCE_CEILING,
  DEFAULT_ALLOWANCE_PERIOD, DEFAULT_BANKRUPTCY_RESET, DEFAULT_BANKRUPTCY_THRESHOLD, DEFAULT_BUY_FEE_BASIS_POINTS, dueAllowanceGrant, economyReportKinds, economyWeekMs,
  economyWeekStart, economyWeeks, getEntry, isAdminId, isAdminIds, isAnnouncementText, isChoiceList,
  isEventEnded, isEventRecord, isExcludedIds, isFeatureFlagName, isFeatureFlagValue, isMarketId, leagueDeadline, leaguePodium, leagueStandings, LEAGUE_MARKET_REFUSAL,
  isKnownInteractionAction, isMarketArt, isMarketLink, isMarketNoteText, isParlayLegs, isPromoList, isThemeOverride, linkState, MARKET_NOTE_LIMIT, marketLinks,
  marketResolutionRefusal, parlayCriteria, parlayState, planSettleNow, planTradeUndo, putEntry, themeOptions,
  isResultPushEndpoint, isResultPushKeys, isShopItemId, isShopPrice, isShopSlot, ownedItemLimit, resolveFlair, resultPushDeviceLimit, retiredTitles, shopCatalog,
} from "@monyo-markets/contract";
import type {
  AuditEntry, AuditSource, EconomyRecord, EventRecord, Market, MarketArt, MarketLink, MarketNote, MarketView,
  Player, Position, PromoSlide, Quote, ResultPushSubscription, Results, SetFeatureFlag, SetResultPush, SettleNow, SitePlayerAction,
  State, TasteAuditAction, TradeRecord, TradeWindow, UndoTrades,
} from "@monyo-markets/contract";
import { appendAudit, auditMarketFields, summarizePayout } from "../admin/index.ts";
import { applyFillCost, seedPositionCosts } from "@monyo-markets/contract";
import {
  assertChoiceLimit, buyFill, choiceBuyFill, choiceSellProceeds, DEFAULT_MARKET_LIQUIDITY,
  opposite, sellProceeds,
} from "@monyo-markets/contract";
import type { Side } from "@monyo-markets/contract";
import { parlayOpeningGap, pricingShares } from "@monyo-markets/contract/pricing";
import type { ShopAction, ShopBuy, ShopEquip, ShopItem, ShopPurchase } from "@monyo-markets/contract";
import { openStateStore } from "../storage/index.ts";
import type { StateWriter } from "../storage/index.ts";
import { bankruptcyPartners } from "./bankruptcy-partners.ts";
import { canUseCreatorFallback, choiceHoldings, creatorHasSettlementConflict, deleteMarketParlayRefusal, hasTraded, isUnsettled, leaderboard, markets, positions, status, view } from "@monyo-markets/contract";
import { checkTeaming, markUndoneFlags } from "./teaming.ts";
import type { TeamingNotice } from "./teaming.ts";

export type { Side } from "@monyo-markets/contract";
export type { JobDeclaration, LeaderboardRow, MarketView, Player, PositionView, Quote, Results } from "@monyo-markets/contract";

type DependentChange = {
  marketId: string;
  kind: "conditionVoided" | "voided" | "yes" | "no" | "reversed" | "refresh";
};

export type MarketDependentsNotice = {
  actorId: string;
} & (
  { parentId: string; changes: readonly DependentChange[] }
  | { parentId?: never; changes: readonly { marketId: string; kind: "refresh" }[] }
);

type SettlementChange =
  | { kind: "resolved" | "reversed"; winner: string }
  | { kind: "voided" };

export type MarketSettlementNotice = SettlementChange & {
  marketId: string;
  question: string;
  players: ReadonlyMap<string, SettlementRecipient>;
};

type SettlementRecipient = {
  amount: number;
  outcomes: string[];
  resultDms: boolean;
  resultPush: readonly ResultPushSubscription[];
};

export type EngineOptions = {
  botUserId?: string;
  dataDir: string;
  now: () => number;
  adminIds?: readonly string[];
  isActiveMember?: (userId: string) => boolean;
  liquidity?: number;
  buyFeeBasisPoints?: number;
  unsettledLimit?: number;
  weeklyCreationLimit?: number;
  allowanceAmount?: number;
  allowanceCeiling?: number;
  allowancePeriod?: "weekly" | "monthly" | "quarterly";
  bankruptcyThreshold?: number;
  bankruptcyReset?: number;
  shopCatalog?: readonly ShopItem[];
  quoteLifetimeMs?: number;
  siteRequestLimit?: number;
  writeState?: StateWriter;
  onSettleNowRefund?: (eventAt: string, question: string, changes: ReadonlyMap<string, number>) => void | Promise<void>;
  onTradeUndo?: (window: TradeWindow, question: string, changes: ReadonlyMap<string, number>) => void | Promise<void>;
  onTeamingFlag?: (notice: TeamingNotice, question: string) => void | Promise<void>;
  onMarketDependents?: (notice: MarketDependentsNotice) => void | Promise<void>;
  onMarketSettlement?: (notice: MarketSettlementNotice) => void | Promise<void>;
  onLeagueFinal?: () => Promise<void>;
  onPublicTitlesChanged?: (actorId: string, playerId?: string) => void | Promise<void>;
};

type Trade = Pick<Quote, "marketId" | "trade" | "side" | "amount">;
type SetResultDms = { kind: "setResultDms"; enabled: boolean };
type EventFields = {
  eventKind: EventRecord["kind"];
  name: string;
  description: string;
  startsAt: number;
  endsAt: number;
  scoreDays?: number;
};
type EventAction =
  | ({ kind: "createEvent" } & EventFields)
  | ({ kind: "updateEvent"; eventId: string } & EventFields)
  | { kind: "setMarketEvent"; marketId: string; eventId: string | null };
type AdminMarketAction =
  | { kind: "close"; marketId: string }
  | { kind: "deleteMarket"; marketId: string }
  | { kind: "clearCreatorBetLock"; marketId: string }
  | {
      kind: "editMarket";
      marketId: string;
      question?: string;
      criteria?: string;
      closeAt?: number;
      decideAt?: number;
      excludedIds?: string[];
    }
  | { kind: "reopenMarket"; marketId: string; expectedSettlement: Market["settlement"] };
type AdminAction = { reason: string; source: AuditSource } & (
  | AdminMarketAction
  | { kind: "undoBankruptcy"; playerId: string }
  | { kind: "resetPlayer"; playerId: string }
  | { kind: "adjustBalance"; playerId: string; delta: number }
  | { kind: "setAdmin"; userId: string; enabled: boolean }
  | { kind: "setModerator"; userId: string; enabled: boolean }
  | SetFeatureFlag
);
type Creation = {
  question: string;
  criteria: string;
  closeAt: number;
  decideAt: number;
  excludedIds?: string[];
  creatorWontBet?: boolean;
  marketKind?: Market["kind"];
  choices?: string[];
  condition?: MarketLink;
  legs?: readonly MarketLink[];
  eventId?: string;
};

export type Action =
  | ({ kind: "create" } & Creation)
  | { kind: "post"; marketId: string; channel: string; ts: string }
  | { kind: "market" | "close"; marketId: string }
  | { kind: "void"; marketId: string }
  | { kind: "resolve"; marketId: string; winner: string }
  | { kind: "setArt"; marketId: string; art: MarketArt | null }
  | { kind: "exclude"; marketId: string; excludedIds: string[] }
  | { kind: "setMarketNote"; marketId: string; text: string }
  | ({ kind: "quote" } & Trade)
  | { kind: "confirm"; quoteId: string }
  | { kind: "setTheme"; selection: string }
  | { kind: "setAnnouncement"; text: string | null }
  | { kind: "setPromos"; promos: PromoSlide[] }
  | SetResultDms | SetResultPush
  | EventAction
  | { kind: "bankrupt" | "balance" | "positions" | "markets" | "leaderboard" }
  | ShopAction
  | UndoTrades | SettleNow
  | AdminAction;

export type SiteManage = SitePlayerAction | SetFeatureFlag | SetResultDms | SetResultPush | EventAction | Extract<Action, { kind: "setMarketNote" }>
  | SettleNow | (UndoTrades & { preview: string }) | ({ marketId: string } & (
  { kind: "close"; reason: string } | { kind: "resolve"; winner: string } |
  { kind: "void" } | { kind: "exclude"; excludedIds: string[] } | { kind: "clearCreatorBetLock"; reason: string } |
  { kind: "deleteMarket"; reason: string } |
  { kind: "editMarket"; reason: string; question: string; criteria: string;
    closeAt: number | null; decideAt: number | null; excludedIds?: string[] } |
  { kind: "reopenMarket"; reason: string; expectedSettlement: Extract<Market["settlement"], { status: "resolved" }> }
));
export type SiteTrade = ({ kind: "quote" } & Trade) | { kind: "confirm"; quoteId: string };
export type SiteReply =
  | { status: 200; body: { kind: "quoted"; quote: Quote; revision: number } | (Results["confirm"] & { revision: number }) }
  | { status: 422; body: { kind: "refused"; text: string } };
type SiteRecord = SiteReply & { actorId: string; digest: string; at: string };
type SiteState = State & { siteRequests?: Record<string, SiteRecord> };

const ADMIN_BALANCE_LIMIT = 1_000_000_000;
// Far past the 30-second signature window, so pruning never drops a record a valid retry could reach.
const siteRequestHorizonMs = 15 * 60 * 1000;

const weekMs = 7 * 24 * 60 * 60 * 1000;

export class ShopPriceChanged extends Error {
  readonly price: number;

  constructor(price: number) {
    super("Price changed. Review the new price.");
    this.price = price;
  }
}

export class ShopRequestConflict extends Error {}

function integer(value: number, name: string, minimum = Number.MIN_SAFE_INTEGER): number {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`${name} must be a safe integer of at least ${minimum}`);
  }
  return value;
}

function text(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${name} is required`);
  return value;
}

function outcome(market: Market, value: string): void {
  if (market.choices) {
    if (!market.choices.includes(value)) throw new Error("Select a choice");
    return;
  }
  if (value !== "YES" && value !== "NO") throw new Error("Side must be YES or NO");
}

function emptyShares(choices?: string[]) {
  return choices ? Object.fromEntries(choices.map((label) => [label, 0])) : { YES: 0, NO: 0 };
}

function instant(value: number): string {
  return new Date(integer(value, "Time")).toISOString();
}

function decisionInstant(value: number, label = "Decided by"): string {
  if (!Number.isSafeInteger(value)) throw new Error(`${label} must be a valid date and time.`);
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error(`${label} must be a valid date and time.`);
  return date.toISOString();
}

function assertDecisionOrder(closeAt: string, decideAt?: string): void {
  if (decideAt !== undefined && Date.parse(decideAt) < Date.parse(closeAt)) {
    throw new Error("Decided by must be at or after betting closes.");
  }
}

function settings(options: EngineOptions) {
  const allowancePeriod = options.allowancePeriod ?? DEFAULT_ALLOWANCE_PERIOD;
  if (allowancePeriod !== "weekly" && allowancePeriod !== "monthly" && allowancePeriod !== "quarterly") {
    throw new Error("Allowance period must be weekly, monthly or quarterly");
  }
  const liquidity = integer(options.liquidity ?? DEFAULT_MARKET_LIQUIDITY, "Liquidity", 10);
  if (liquidity > 100_000) throw new Error("Liquidity must be at most 100000");
  const buyFeeBasisPoints = integer(options.buyFeeBasisPoints ?? DEFAULT_BUY_FEE_BASIS_POINTS, "Buy fee basis points", 0);
  if (buyFeeBasisPoints > 10_000) throw new Error("Buy fee basis points must be at most 10000");
  const items = new Map<string, ShopItem>();
  for (const item of options.shopCatalog ?? shopCatalog) {
    if (!isShopItemId(item.id) || !isShopPrice(item.price) || !isShopSlot(item.kind) || items.has(item.id)) {
      throw new Error("Invalid shop catalog item");
    }
    items.set(item.id, { ...item });
  }
  return {
    liquidity,
    buyFeeBasisPoints,
    shopCatalog: items,
    equipmentCatalog: new Map([...retiredTitles.map(item => [item.id, item] as const), ...items]),
    unsettledLimit: integer(options.unsettledLimit ?? 5, "Unsettled limit", 0),
    weeklyCreationLimit: integer(options.weeklyCreationLimit ?? 10, "Weekly creation limit", 0),
    allowanceAmount: integer(options.allowanceAmount ?? DEFAULT_ALLOWANCE_AMOUNT, "Allowance", 0),
    allowanceCeiling: integer(options.allowanceCeiling ?? DEFAULT_ALLOWANCE_CEILING, "Allowance ceiling", 0),
    allowancePeriod,
    bankruptcyThreshold: integer(options.bankruptcyThreshold ?? DEFAULT_BANKRUPTCY_THRESHOLD, "Bankruptcy threshold", 0),
    bankruptcyReset: integer(options.bankruptcyReset ?? DEFAULT_BANKRUPTCY_RESET, "Bankruptcy reset", 0),
    quoteLifetimeMs: integer(options.quoteLifetimeMs ?? 60_000, "Quote lifetime", 1),
    siteRequestLimit: integer(options.siteRequestLimit ?? 5_000, "Site request limit", 1),
  };
}

type Settings = ReturnType<typeof settings>;
type MarketChangeContext = {
  state: State;
  now: number;
  dependentChanges: DependentChange[];
  settlementNotices: MarketSettlementNotice[];
};
type ActionContext = MarketChangeContext & {
  config: Settings;
  actorId: string;
  isAdmin: boolean;
  player: Player;
  teamingNotices: TeamingNotice[];
  requestId?: string;
  source?: "site";
};

function initialPlayer(periodStart: number): Player {
  return { balance: 1000, allowancePeriodStart: periodStart, bankruptcyCount: 0, bankruptcyMonth: null };
}

function preparePlayer(state: State, actorId: string, now: number, config: Settings) {
  const periodStart = allowancePeriodStart(now, config.allowancePeriod);
  const existing = getEntry(state.players, actorId);
  if (!existing) {
    const player = initialPlayer(periodStart);
    putEntry(state.players, actorId, player);
    appendEconomy(state, { at: instant(now), kind: "signup", amount: player.balance, userId: actorId });
    return { player, changed: true };
  }
  const granted = dueAllowanceGrant(existing, periodStart, config.allowanceAmount, config.allowanceCeiling);
  if (granted !== undefined) {
    existing.balance = integer(existing.balance + granted, "Balance");
    appendEconomy(state, { at: instant(now), kind: "allowance", amount: granted, userId: actorId });
    existing.allowancePeriodStart = periodStart;
    return { player: existing, changed: true };
  }
  return { player: existing, changed: false };
}

function findMarket(state: State, marketId: string, includeDeleted = false): Market {
  const market = getEntry(state.markets, marketId);
  if (!market || (market.deletedAt && !includeDeleted)) throw new Error("Market not found");
  return market;
}

function marketExclusions(state: State, ids: string[], market: Pick<Market, "condition" | "legs">): string[] {
  if (!isExcludedIds(ids)) throw new Error("Invalid excluded player IDs.");
  const links = marketLinks(market);
  if (!links.length) return [...ids];
  return [...new Set([...ids, ...links.flatMap(link => getEntry(state.markets, link.marketId)?.excludedIds ?? [])])];
}

function assertParlayDates(legs: readonly Market[], closeAt: string, decideAt: string | undefined): void {
  if (legs.some(leg => Date.parse(closeAt) > Date.parse(leg.closeAt))) {
    throw new Error("Betting must close by the earliest leg close.");
  }
  if (!decideAt || legs.some(leg => Date.parse(decideAt) < Date.parse(leg.decideAt ?? leg.closeAt))) {
    throw new Error("Decided by must be at or after the latest leg decision.");
  }
}

export function assertCanEditExclusions(actorId: string, staff: boolean, market: Pick<Market, "creatorId" | "settlement">): void {
  if (actorId !== market.creatorId && !staff) {
    throw new Error("Only the creator, an admin, or a moderator can change who can't bet.");
  }
  if (!isUnsettled(market)) throw new Error("Market is already settled.");
}

function findEvent(state: State, eventId: string): EventRecord {
  const event = isMarketId(eventId) ? getEntry(state.events ?? {}, eventId) : undefined;
  if (!event) throw new Error("Event not found.");
  return event;
}

function findMarketEvent(state: State, eventId: string): EventRecord {
  const event = findEvent(state, eventId);
  if (event.kind === "league") throw new Error(LEAGUE_MARKET_REFUSAL);
  return event;
}

function validateCreation({ state, actorId, config, now }: Pick<ActionContext, "state" | "actorId" | "config" | "now">, input: Creation, isHouse = false) {
  text(input.question, "Question");
  if (!input.legs) text(input.criteria, "Resolution criteria");
  const closeAt = instant(input.closeAt);
  if (input.closeAt <= now) throw new Error("Betting must close in the future.");
  const decideAt = decisionInstant(input.decideAt);
  assertDecisionOrder(closeAt, decideAt);
  if (input.eventId !== undefined && isEventEnded(findMarketEvent(state, input.eventId), now)) {
    throw new Error("Event has ended.");
  }
  if (input.marketKind !== undefined && input.marketKind !== "binary" && input.marketKind !== "choice") {
    throw new Error("Select a market type");
  }
  let choices: string[] | undefined;
  if (input.marketKind === "choice") {
    const labels = Array.isArray(input.choices)
      ? Array.from(input.choices, (label) => typeof label === "string" ? label.trim() : label)
      : undefined;
    if (!isChoiceList(labels)) throw new Error("Enter 2 to 10 unique choices, up to 40 characters each");
    choices = labels;
  }

  // The per-creator caps throttle players; house markets (daily, outage, manual) must never be refused by them.
  const createdByActor = Object.values(state.markets).filter((market) => market.creatorId === actorId);
  if (!isHouse && createdByActor.filter(isUnsettled).length >= config.unsettledLimit) {
    throw new Error("Unsettled market limit reached");
  }
  if (!isHouse && createdByActor.filter((market) => Date.parse(market.createdAt) > now - weekMs).length >= config.weeklyCreationLimit) {
    throw new Error("Weekly creation limit reached");
  }

  const requestedExclusions = input.excludedIds === undefined ? [] : input.excludedIds;
  const { condition, legs } = input;
  if (legs !== undefined) {
    if (condition || choices) throw new Error("Parlays must be binary and can't have a condition.");
    if (!isParlayLegs(legs)) throw new Error("Choose 2 to 4 different markets and their outcomes.");
    const legMarkets = legs.map(link => {
      const leg = findMarket(state, link.marketId);
      if (status(leg, now) !== "open") throw new Error("Every parlay leg must be open.");
      if (marketLinks(leg).length) throw new Error("Parlay legs can't be conditional markets or parlays.");
      outcome(leg, link.outcome);
      return leg;
    });
    assertParlayDates(legMarkets, closeAt, decideAt);
    return { closeAt, decideAt, legs: legs.map(leg => ({ ...leg })), excludedIds: marketExclusions(state, requestedExclusions, { legs }) };
  }
  if (condition === undefined) {
    return { closeAt, decideAt, choices, excludedIds: marketExclusions(state, requestedExclusions, {}) };
  }
  if (!isMarketLink(condition)) throw new Error("Choose a condition market and outcome.");
  const parent = getEntry(state.markets, condition.marketId);
  if (!parent) throw new Error("Condition market not found.");
  if (status(parent, now) !== "open") throw new Error("The condition market must be open.");
  if (parent.condition) throw new Error("That market already has a condition.");
  if (parent.legs) throw new Error("A parlay can't be a condition market.");
  try {
    outcome(parent, condition.outcome);
  } catch {
    throw new Error("Condition outcome must belong to the linked market.");
  }
  if (input.decideAt < Date.parse(parent.decideAt ?? parent.closeAt)) {
    throw new Error("Decided by must be at or after the condition market's decision time.");
  }
  return {
    closeAt,
    decideAt,
    choices,
    condition: { ...condition },
    excludedIds: marketExclusions(state, requestedExclusions, { condition }),
  };
}

function openingGapForLegs(state: State, legs: readonly MarketLink[], liquidity: number, now: number) {
  const prices: number[] = [];
  for (const { marketId, outcome } of legs) {
    const leg = getEntry(state.markets, marketId);
    if (!leg) return undefined;
    prices.push(view(leg, now).priceBasisPoints[outcome]);
  }
  return parlayOpeningGap(prices, liquidity);
}

function createMarket(context: Pick<ActionContext, "state" | "actorId" | "config" | "now">, input: Creation, isHouse = false): MarketView {
  const { state, actorId, config, now } = context;
  const { closeAt, decideAt, choices, excludedIds, condition, legs } = validateCreation(context, input, isHouse);
  const openingGap = legs && openingGapForLegs(state, legs, config.liquidity, now);
  if (legs && openingGap === undefined) throw new Error("Parlay leg not found.");
  const market: Market = {
    id: randomUUID(), creatorId: actorId, question: input.question, criteria: legs ? parlayCriteria() : input.criteria, excludedIds,
    // Older builds need this field to load state after a rollback.
    jobDeclaration: "not-about-a-job", createdAt: instant(now), closeAt, decideAt, earlyClosed: false,
    settlement: null, liquidity: config.liquidity, outstanding: emptyShares(choices), positions: {},
    ...(choices ? { kind: "choice", choices } : {}),
    ...(input.creatorWontBet && { creatorWontBet: true }),
    ...(condition && { condition }),
    ...(legs && { legs, openingGap }),
    ...(input.eventId !== undefined && { eventId: input.eventId }),
  };
  putEntry(state.markets, market.id, market);
  return view(market, now);
}

function closeMarket({ state, now, dependentChanges }: Pick<ActionContext, "state" | "now" | "dependentChanges">, market: Market): MarketView {
  if (status(market, now) !== "open") throw new Error("Market is not open");
  market.earlyClosed = true;
  for (const parlay of activeMarketDependents(Object.values(state.markets), market.id)) {
    if (!parlay.legs || status(parlay, now) !== "open") continue;
    parlay.earlyClosed = true;
    dependentChanges.push({ marketId: parlay.id, kind: "refresh" });
  }
  return view(market, now);
}

function recordCredits(state: State, position: Position, record: EconomyRecord): void {
  const player = state.players[record.userId];
  player.balance = integer(player.balance + record.amount, "Balance");
  position.netCredits = integer(position.netCredits + record.amount, "Net credits");
  appendEconomy(state, record);
}

function chargeCredits({ state, player, actorId, now }: ActionContext,
  price: number, details: Pick<EconomyRecord, "kind" | "itemId">): void {
  if (player.balance < price) throw new Error("Insufficient credits.");
  player.balance -= price;
  appendEconomy(state, { ...details, at: instant(now), amount: -price, userId: actorId });
}

function shopBuy(context: ActionContext, { itemId, expectedPrice }: ShopBuy): ShopPurchase {
  const { player, config } = context;
  const item = config.shopCatalog.get(itemId);
  if (!item) throw new Error("Unknown shop item.");
  if (player.owned?.includes(itemId)) throw new Error("You already own this item.");
  if (item.price !== expectedPrice) throw new ShopPriceChanged(item.price);
  if ((player.owned?.length ?? 0) >= ownedItemLimit) throw new Error("Item limit reached.");
  chargeCredits(context, item.price, { kind: "shop", itemId });
  (player.owned ??= []).push(itemId);
  return { itemId, price: item.price, balance: player.balance };
}

function equip(player: Player | undefined, catalog: Settings["equipmentCatalog"], { slot, itemId }: ShopEquip): boolean {
  if (!isShopSlot(slot)) throw new Error("Unknown cosmetic slot.");
  if (itemId !== null && (!player?.owned?.includes(itemId) || catalog.get(itemId)?.kind !== slot)) {
    throw new Error("Choose an owned item for this slot.");
  }
  if (!player || player.equipped?.[slot] === (itemId ?? undefined)) return false;
  if (itemId === null) delete player.equipped?.[slot];
  else (player.equipped ??= {})[slot] = itemId;
  return true;
}

function showsPublicTitles(state: State): boolean {
  return state.featureFlags?.cosmetics === "everyone";
}

const creatorConflict = "You bet on this market, so a moderator will decide it.";

function checkCreatorConflict(state: State, market: Market, actorId: string, allowFallback = false): true | undefined {
  if (actorId !== market.creatorId || !creatorHasSettlementConflict(market, state.trades, Object.values(state.markets))) return;
  if (allowFallback && canUseCreatorFallback(state, actorId)) return true;
  throw new Error(hasTraded(market, actorId, state.trades) ? creatorConflict : "You bet on a linked market. A moderator will decide.");
}

function assertCanResolveMarket(actorId: string, staff: boolean, market: Market): void {
  if (actorId !== market.creatorId && !staff) {
    throw new Error("Only the creator, an admin, or a moderator can resolve this market.");
  }
}

function assertMarketReadyToResolve(state: State, market: Market, now: number): void {
  const refusal = marketResolutionRefusal(market, status(market, now), state.markets);
  if (refusal) throw new Error(refusal);
}

function resolveMarket(context: ActionContext, market: Market, winner: string): MarketView {
  outcome(market, winner);
  assertMarketReadyToResolve(context.state, market, context.now);
  return payMarket(context, market, winner);
}

function recordSettlementCredits({ state, now, settlementNotices }: MarketChangeContext, market: Market, change: SettlementChange): void {
  const players = new Map<string, SettlementRecipient>();
  const at = instant(now);
  const kind = change.kind === "voided" ? "refund" : "payout";
  for (const [userId, position] of Object.entries(market.positions)) {
    const amount = change.kind === "voided" ? -position.netCredits
      : position.shares[change.winner] * (change.kind === "reversed" ? -1 : 1);
    recordCredits(state, position, { at, kind, amount, userId, marketId: market.id });
    const notifications = state.players[userId].notifications;
    const resultDms = notifications?.resultDms === true;
    const resultPush = notifications?.resultPush ?? [];
    if (!resultDms && !resultPush.length) continue;
    const outcomes = Object.keys(position.shares).filter(outcome => position.shares[outcome] > 0);
    if (outcomes.length || (change.kind === "voided" && amount !== 0)) players.set(userId, { amount, outcomes, resultDms, resultPush });
  }
  if (players.size) settlementNotices.push({ ...change, marketId: market.id, question: market.question, players });
}

function payMarket(context: MarketChangeContext, market: Market, winner: string): MarketView {
  const { now } = context;
  recordSettlementCredits(context, market, { kind: "resolved", winner });
  const previousSettlement = market.lastReopenedSettlementAt;
  const settledAt = previousSettlement === undefined ? now : Math.max(now, Date.parse(previousSettlement) + 1);
  market.settlement = { status: "resolved", winner, settledAt: instant(settledAt) };
  return view(market, now);
}

function voidMarket(context: MarketChangeContext, market: Market, voidCause?: "condition"): MarketView {
  const { now } = context;
  if (market.settlement?.status === "voided") throw new Error("Market is already voided");

  recordSettlementCredits(context, market, { kind: "voided" });
  for (const position of Object.values(market.positions)) {
    delete position.costMicros;
    delete position.costShares;
    position.shares = emptyShares(market.choices);
  }
  market.outstanding = emptyShares(market.choices);
  market.settlement = { status: "voided", settledAt: instant(now), ...(voidCause && { voidCause }) };
  return view(market, now);
}

function redeemablePairs(market: Market, actorId: string, side: Side, fillShares: number): number {
  const held = getEntry(market.positions, actorId)?.shares;
  return held ? Math.min(held[side] + fillShares, held[opposite(side)]) : 0;
}

function assertBuyBalance(balance: number, total: number, basisPoints: number): void {
  if (balance < total) {
    const available = buyBudget(Math.max(0, balance), basisPoints);
    throw new Error(`Insufficient credits. Most you can buy with: ${available}.`);
  }
}

function tradeTerms(context: ActionContext, market: Market, input: Trade) {
  if (status(market, context.now) !== "open") throw new Error("Market is not open");
  outcome(market, input.side);
  integer(input.amount, "Trade amount", 0);
  const { outstanding, liquidity } = market;
  if (input.trade === "buy") {
    if (market.creatorWontBet && context.actorId === market.creatorId) throw new Error("You said you won't bet on this market.");
    const excludedFromMarket = market.excludedIds.includes(context.actorId);
    const excludedFromLink = marketLinks(market).some(link =>
      getEntry(context.state.markets, link.marketId)?.excludedIds.includes(context.actorId));
    if (excludedFromMarket || excludedFromLink) {
      throw new Error("You can't bet on this market.");
    }
    const { balance } = context.player;
    const { buyFeeBasisPoints } = context.config;
    assertBuyBalance(balance, input.amount, buyFeeBasisPoints);
    const fill = market.choices
      ? choiceBuyFill(outstanding, input.side, input.amount, liquidity)
      : buyFill(pricingShares(market), input.side as Side, input.amount, liquidity);
    if (fill.shares === 0) throw new Error("Budget buys zero shares");
    const fee = buyFee(fill.credits, buyFeeBasisPoints);
    assertBuyBalance(balance, fill.credits + fee, buyFeeBasisPoints);
    const redeemed = market.choices ? 0 : redeemablePairs(market, context.actorId, input.side as Side, fill.shares);
    return { ...fill, ...(redeemed > 0 ? { redeemed } : {}), ...(fee > 0 ? { fee } : {}) };
  }

  if (input.trade !== "sell") throw new Error("Trade must be a buy or sell");
  const held = getEntry(market.positions, context.actorId)?.shares[input.side] ?? 0;
  if (input.amount === 0 || input.amount > held) throw new Error("Sell requires a positive share count you hold");
  if (market.choices) {
    assertChoiceLimit(market.choices.map((label) => outstanding[label] - (label === input.side ? input.amount : 0)), liquidity);
  }
  const credits = market.choices
    ? choiceSellProceeds(outstanding, input.side, input.amount, liquidity)
    : sellProceeds(pricingShares(market), input.side as Side, input.amount, liquidity);
  return { shares: input.amount, credits };
}

function currentQuote(context: ActionContext, market: Market, trade: Trade) {
  const terms = tradeTerms(context, market, trade);
  const { marketId, side, amount } = trade;
  const shares: Market["outstanding"] = market.choices ? market.outstanding : pricingShares(market);
  return {
    quote: {
      id: randomUUID(), actorId: context.actorId, marketId, trade: trade.trade, side, amount,
      ...(market.choices ? { marketKind: "choice" as const } : {}),
      ...terms, expiresAt: integer(context.now + context.config.quoteLifetimeMs, "Quote expiry"),
    },
    shareGap: market.choices ? market.choices.map((label) => shares[side] - shares[label])
      : shares[side] - shares[opposite(side as Side)],
  };
}

function quoteTrade(context: ActionContext, input: Trade): Quote {
  const quoted = currentQuote(context, findMarket(context.state, input.marketId), input);
  putEntry(context.state.quotes, quoted.quote.id, quoted);
  return quoted.quote;
}

function awardEventBadges(state: State, trade: TradeRecord): void {
  if (trade.trade !== "buy" || !state.events) return;
  const player = getEntry(state.players, trade.userId);
  const market = getEntry(state.markets, trade.marketId);
  if (!player || !market) return;

  const eventIds = [market.eventId];
  for (const leg of market.legs ?? []) {
    eventIds.push(getEntry(state.markets, leg.marketId)?.eventId);
  }

  for (const eventId of eventIds) {
    if (!eventId || player.eventBadges?.some(badge => badge.eventId === eventId)) continue;
    const event = getEntry(state.events, eventId);
    if (!event || event.kind === "league") continue;

    const badge = { eventId, eventName: event.name, awardedAt: trade.at };
    (player.eventBadges ??= []).push(badge);
  }
}

function backfillEventBadges(state: State): boolean {
  if (state.eventBadgesBackfilled) return false;
  state.eventBadgesBackfilled = true;
  if (state.trades.length === 0) return false;

  for (const trade of state.trades) awardEventBadges(state, trade);
  return true;
}

function confirmTrade(context: ActionContext, quoteId: string): Results["confirm"] {
  const { state, actorId, player, now } = context;
  const pending = getEntry(state.quotes, quoteId);
  if (!pending) throw new Error("This quote was already used or has expired.");
  if (pending.quote.actorId !== actorId) throw new Error("Quote does not belong to this player");
  const original = pending.quote;
  const market = findMarket(state, original.marketId);
  const updated = currentQuote(context, market, original);
  delete state.quotes[quoteId];

  const previousGap = pending.shareGap;
  const nextGap = updated.shareGap;
  const fee = original.fee ?? 0;
  const priceMoved = Array.isArray(nextGap)
    ? !Array.isArray(previousGap) || previousGap.length !== nextGap.length
      || nextGap.some((quantity, index) => previousGap[index] !== quantity)
    : previousGap !== nextGap;
  if (now >= original.expiresAt || priceMoved
    || original.credits !== updated.quote.credits || original.shares !== updated.quote.shares
    || (original.redeemed ?? 0) !== (updated.quote.redeemed ?? 0) || fee !== (updated.quote.fee ?? 0)) {
    putEntry(state.quotes, updated.quote.id, updated);
    return { kind: "requoted", quote: updated.quote };
  }

  const position = getEntry(market.positions, actorId) ?? { shares: emptyShares(market.choices), netCredits: 0 };
  applyFillCost(position, updated.quote);
  const direction = original.trade === "buy" ? 1 : -1;
  position.shares[original.side] += direction * original.shares;
  market.outstanding[original.side] += direction * original.shares;
  const redeemed = updated.quote.redeemed ?? 0;
  if (redeemed > 0) {
    position.shares.YES -= redeemed;
    position.shares.NO -= redeemed;
    market.outstanding.YES -= redeemed;
    market.outstanding.NO -= redeemed;
  }
  position.costShares = { ...position.shares };
  recordCredits(state, position, {
    at: instant(now), kind: original.trade, amount: redeemed - direction * original.credits, userId: actorId, marketId: market.id,
  });
  if (fee > 0) {
    recordCredits(state, position, { at: instant(now), kind: "buy", amount: -fee, fee: true, userId: actorId, marketId: market.id });
  }
  putEntry(market.positions, actorId, position);
  const { marketId, trade, side, shares, credits } = original;
  const record: TradeRecord = {
    marketId, userId: actorId, trade, side, shares, credits,
    ...(redeemed > 0 ? { redeemed } : {}),
    ...(fee > 0 ? { fee } : {}),
    prices: view(market, now).priceBasisPoints,
    at: instant(now),
  };
  appendTrade(state, record);
  awardEventBadges(state, record);
  try {
    context.teamingNotices.push(...checkTeaming(state, record, original.id, position.shares));
  } catch (error) {
    console.error("Teaming detection failed", error);
  }
  return { kind: "filled", quote: original, balance: player.balance };
}

function effectiveBankruptcyAt(player: Player): string | undefined {
  const bankruptcy = player.lastBankruptcy;
  return bankruptcy?.undone ? bankruptcy.priorAt : bankruptcy?.at;
}

function bankrupt(context: ActionContext): Player {
  const { state, actorId, player, config, now } = context;
  const eligibility = bankruptcyEligibility(state, actorId, player, now, config.bankruptcyThreshold);
  if (eligibility.reason !== undefined) throw new Error(eligibility.reason);
  const priorAt = effectiveBankruptcyAt(player);
  player.lastBankruptcy = {
    delta: integer(config.bankruptcyReset - player.balance, "Bankruptcy adjustment"),
    priorCount: player.bankruptcyCount, priorMonth: player.bankruptcyMonth, at: instant(now),
    ...(priorAt === undefined ? {} : { priorAt }),
  };
  player.balance = config.bankruptcyReset;
  appendEconomy(state, { at: instant(now), kind: "bankruptcy", amount: player.lastBankruptcy.delta, userId: actorId });
  player.bankruptcyMonth = eligibility.period;
  player.bankruptcyCount = integer(player.bankruptcyCount + 1, "Bankruptcy count");
  return player;
}

function applyMarketModeration(
  context: ActionContext, action: Extract<Action, { kind: "resolve" | "void" | "exclude" }>,
): MarketView {
  const { state, actorId, now, requestId } = context;
  const market = findMarket(state, action.marketId);
  const settlementAction = action.kind !== "exclude";
  const moderator = state.moderators?.includes(actorId) === true;
  const staff = context.isAdmin || moderator;
  if (action.kind === "resolve") {
    assertCanResolveMarket(actorId, staff, market);
    if (market.legs) assertMarketReadyToResolve(state, market, now);
  }
  if (action.kind === "void" && !staff) {
    throw new Error("Only an admin or moderator can void a market");
  }

  const creatorConflictFallback = settlementAction ? checkCreatorConflict(state, market, actorId, true) : undefined;
  const audited = creatorConflictFallback || action.kind === "void"
    || (actorId !== market.creatorId && (action.kind === "resolve" || context.isAdmin))
    || (action.kind === "exclude" && moderator);
  const before = audited ? auditMarketFields(market, settlementAction) : undefined;
  const payout = audited && settlementAction
    ? summarizePayout(market, action.kind === "resolve" ? action.winner : undefined) : undefined;
  let result: MarketView;
  switch (action.kind) {
    case "resolve": result = resolveMarket(context, market, action.winner); break;
    case "void": result = voidMarket(context, market); break;
    case "exclude":
      assertCanEditExclusions(actorId, staff, market);
      market.excludedIds = marketExclusions(state, action.excludedIds, market);
      result = view(market, now);
      break;
  }
  if (before) {
    appendAudit(state, { adminId: actorId, action: action.kind, subject: market.id, source: context.source ?? "slack", requestId,
      at: instant(now), payout, creatorConflictFallback }, before, auditMarketFields(market, settlementAction));
  }
  if (settlementAction) reconcileDependents(context, market, {
    adminId: actorId, source: context.source ?? "slack", requestId, at: instant(now),
  });
  return result;
}

type AuditDetails = Omit<AuditEntry, "changes" | "subject">;

function eventAuditFields(event?: EventRecord) {
  return {
    kind: event?.kind ?? null,
    name: event?.name ?? null,
    description: event?.description || null,
    startsAt: event?.startsAt ?? null,
    endsAt: event?.endsAt ?? null,
    scoreDays: event?.scoreDays ?? null,
  };
}

function assertPlayerEventAction(state: State, action: EventAction, actorId: string) {
  const staffOnly = new Error("Admin or moderator access required.");
  if (action.kind === "setMarketEvent" || action.eventKind !== "event") throw staffOnly;
  if (action.kind === "updateEvent") {
    const event = findEvent(state, action.eventId);
    if (event.kind !== "event") throw staffOnly;
    if (event.createdBy !== actorId) throw new Error("Only the creator or staff can edit this event.");
  }
}

function applyEventAction(state: State, action: EventAction, audit: AuditDetails, now: number, staff: boolean): EventRecord | MarketView {
  if (action.kind === "setMarketEvent") {
    const market = findMarket(state, action.marketId);
    const { eventId } = action;
    if (eventId !== null) findMarketEvent(state, eventId);
    const before = { eventId: market.eventId ?? null };
    const after = { eventId };
    if (before.eventId === after.eventId) throw new Error("Market event is unchanged.");
    if (eventId === null) delete market.eventId;
    else market.eventId = eventId;
    appendAudit(state, { ...audit, subject: market.id }, before, after);
    return view(market, now, state.trades, Object.values(state.markets));
  }

  const previous = action.kind === "updateEvent" ? findEvent(state, action.eventId) : undefined;
  const id = action.kind === "updateEvent" ? action.eventId : randomUUID();
  const startsAt = decisionInstant(action.startsAt, "Start");
  const endsAt = decisionInstant(action.endsAt, "End");
  if (action.endsAt <= action.startsAt) throw new Error("End must be after start.");
  const event: EventRecord = {
    ...(previous ?? { id, createdBy: audit.adminId, createdAt: audit.at }),
    kind: action.eventKind,
    name: typeof action.name === "string" ? action.name.trim() : action.name,
    description: typeof action.description === "string" ? action.description.trim() : action.description,
    startsAt, endsAt, updatedAt: audit.at,
  };
  if (action.scoreDays !== undefined) event.scoreDays = action.scoreDays;
  else if (event.kind === "event") delete event.scoreDays;
  if (previous) {
    const started = now >= Date.parse(previous.startsAt);
    if (started && event.kind !== previous.kind) throw new Error("Kind is locked after the start.");
    if (previous.kind === "league" && started
      && (startsAt !== previous.startsAt || action.endsAt < Date.parse(previous.endsAt))) {
      throw new Error("After the start, only the end can move later.");
    }
    if (previous.kind === "league" && (previous.snapshot || now >= leagueDeadline(previous))
      && (startsAt !== previous.startsAt || endsAt !== previous.endsAt || event.scoreDays !== previous.scoreDays || event.kind !== previous.kind)) {
      throw new Error("Final league dates and kind are locked.");
    }
  }
  if (!isEventRecord(event)) throw new Error("Invalid event fields.");
  if (event.kind === "league" && action.scoreDays !== undefined && action.scoreDays !== previous?.scoreDays && now >= leagueDeadline(event)) {
    throw new Error("The new scoring deadline must be in the future.");
  }
  if (previous?.kind === "event" && event.kind === "league") {
    const linked = Object.values(state.markets).filter(market => market.eventId === id);
    if (linked.some(market => !market.deletedAt)) throw new Error("Move attached markets before switching to a league.");
    for (const market of linked) delete market.eventId;
  }
  const before = eventAuditFields(previous);
  const after = eventAuditFields(event);
  if (isDeepStrictEqual(before, after)) throw new Error("Event is unchanged.");
  state.events ??= {};
  putEntry(state.events, id, event);
  // Player writes stay out of the capped staff audit so they cannot evict staff entries; createdBy names the owner.
  if (staff) appendAudit(state, { ...audit, subject: id }, before, after);
  return event;
}

function setMarketNote(state: State, action: Extract<Action, { kind: "setMarketNote" }>, editor: {
  actorId: string; staff: boolean; now: number; source: AuditSource; requestId?: string;
}): MarketView {
  const market = findMarket(state, action.marketId);
  const { actorId, staff, now, source, requestId } = editor;
  const ownMarket = actorId === market.creatorId;
  if (!ownMarket && !staff) throw new Error("Only the creator or staff can edit this note.");
  if (!isUnsettled(market)) throw new Error("This market is settled.");
  const noteText = action.text.trim();
  if (noteText && !isMarketNoteText(noteText)) {
    throw new Error(`Use one line of up to ${MARKET_NOTE_LIMIT} characters.`);
  }
  const before = market.note;
  const at = instant(now);
  if (noteText) market.note = { text: noteText, at };
  else delete market.note;
  if (!ownMarket) {
    const auditNote = (note?: MarketNote) => ({ note: note?.text ?? null, noteAt: note?.at ?? null });
    appendAudit(state, { action: action.kind, adminId: actorId, subject: market.id, at, source, requestId },
      auditNote(before), auditNote(market.note));
  }
  return view(market, now, state.trades, Object.values(state.markets));
}

function reversePayout(context: MarketChangeContext, market: Market, settlement: Extract<Market["settlement"], { status: "resolved" }>) {
  const { state } = context;
  const bankruptPlayers: string[] = [];
  const { settledAt, winner } = settlement;
  recordSettlementCredits(context, market, { kind: "reversed", winner });
  for (const userId of Object.keys(market.positions)) {
    const player = state.players[userId];
    const bankruptcyAt = effectiveBankruptcyAt(player);
    if (settledAt === undefined ? player.bankruptcyCount > 0
      : bankruptcyAt !== undefined && Date.parse(bankruptcyAt) >= Date.parse(settledAt)) {
      bankruptPlayers.push(userId);
    }
  }
  if (settledAt !== undefined) market.lastReopenedSettlementAt = settledAt;
  market.settlement = null;
  market.earlyClosed = true;
  return { bankruptPlayers, ...(settledAt === undefined ? { settlementTimeNotRecorded: true as const } : {}) };
}

function reconcileDependents(context: MarketChangeContext, parent: Market,
  entry: Pick<AuditDetails, "adminId" | "source" | "requestId" | "at">): void {
  const { state, dependentChanges } = context;
  for (const market of Object.values(state.markets)) {
    if (!marketLinks(market).some(link => link.marketId === parent.id)) continue;
    const { settlement, condition, legs } = market;
    const details = { ...entry, subject: market.id };
    if (condition) {
      if (parent.deletedAt && settlement?.status === "voided") {
        dependentChanges.push({ marketId: market.id, kind: "refresh" });
      }
      if (!parent.settlement || settlement?.status === "voided" || linkState(condition, state.markets) === "met") continue;
      const before = auditMarketFields(market, true);
      const payout = summarizePayout(market);
      voidMarket(context, market, "condition");
      appendAudit(state, { ...details, action: "void", reason: `Condition not met (${parent.id})`, payout },
        before, auditMarketFields(market, true));
      dependentChanges.push({ marketId: market.id, kind: "conditionVoided" });
      continue;
    }
    if (!legs) continue;
    const result = parlayState(legs, state.markets);
    const winner = result === "yes" ? "YES" : result === "no" ? "NO" : undefined;
    const reason = `Parlay leg updated (${parent.id})`;
    let kind: DependentChange["kind"] = "refresh";
    if (settlement?.status !== "voided") {
      if (result === "voided" || (winner && !settlement)) {
        const before = auditMarketFields(market, true);
        const payout = summarizePayout(market, winner);
        if (winner) {
          market.earlyClosed = true;
          payMarket(context, market, winner);
        } else {
          voidMarket(context, market);
        }
        appendAudit(state, { ...details, action: winner ? "resolve" : "void", reason, payout },
          before, auditMarketFields(market, true));
        kind = winner === "YES" ? "yes" : winner === "NO" ? "no" : "voided";
      } else if (result === "pending" && settlement?.status === "resolved") {
        const before = { ...auditMarketFields(market, true), earlyClosed: market.earlyClosed };
        const reversal = reversePayout(context, market, settlement);
        // Use an independent request ID so the site's leg replay finds the leg audit.
        appendAudit(state, { ...details, ...reversal, action: "reopenMarket", reason, requestId: randomUUID() },
          before, { ...auditMarketFields(market, true), earlyClosed: true });
        kind = "reversed";
      }
    }
    dependentChanges.push({ marketId: market.id, kind });
  }
}

function applyAdminMarket(context: MarketChangeContext, action: AdminMarketAction, entry: AuditDetails): MarketView {
  const { state, now, dependentChanges } = context;
  const market = findMarket(state, action.marketId, action.kind === "deleteMarket");
  const details = { ...entry, subject: market.id };
  if (action.kind === "deleteMarket") {
    if (market.deletedAt) throw new Error("Market is already deleted");
    const refusal = deleteMarketParlayRefusal(state.markets, market.id);
    if (refusal) throw new Error(refusal);
    const before = { ...auditMarketFields(market, true), deletedAt: null, deletedBy: null };
    const settlement = market.settlement;
    if (settlement?.status === "resolved") reversePayout(context, market, settlement);
    const payout = settlement?.status === "voided" ? { playersPaid: 0, totalCreditsPaid: "0" } : summarizePayout(market);
    if (settlement?.status !== "voided") voidMarket(context, market);
    market.deletedAt = entry.at;
    market.deletedBy = entry.adminId;
    market.deletionReason = entry.reason;
    appendAudit(state, { ...details, payout }, before,
      { ...auditMarketFields(market, true), deletedAt: market.deletedAt, deletedBy: market.deletedBy });
    reconcileDependents(context, market, entry);
    return view(market, now);
  }
  if (action.kind === "clearCreatorBetLock") {
    if (!market.creatorWontBet) throw new Error("Creator pledge is already clear");
    delete market.creatorWontBet;
    appendAudit(state, details, { creatorWontBet: true }, { creatorWontBet: false });
    return view(market, now, state.trades);
  }
  if (action.kind === "reopenMarket") {
    if (market.legs) throw new Error("Reopen a parlay through its legs.");
    checkCreatorConflict(state, market, entry.adminId);
    const settlement = market.settlement;
    if (settlement?.status !== "resolved") throw new Error("Only a resolved market can be reopened");
    if (!isDeepStrictEqual(settlement, action.expectedSettlement)) throw new Error("Settlement changed");
    const before = { ...auditMarketFields(market, true), earlyClosed: market.earlyClosed };
    const reversal = reversePayout(context, market, settlement);
    appendAudit(state, { ...details, ...reversal },
      before, { ...auditMarketFields(market, true), earlyClosed: true });
    reconcileDependents(context, market, entry);
  } else {
    const fields = () => ({
      question: market.question,
      criteria: market.criteria,
      closeAt: market.closeAt,
      decideAt: market.decideAt ?? null,
      earlyClosed: market.earlyClosed,
      excludedIds: market.excludedIds,
    });
    const before = fields();
    const creatorConflictFallback = action.kind === "close" ? checkCreatorConflict(state, market, entry.adminId, true) : undefined;
    if (action.kind === "close") {
      closeMarket({ state, now, dependentChanges }, market);
    } else {
      if (!isUnsettled(market)) throw new Error("Market is already settled");
      if (action.question !== undefined) market.question = text(action.question, "Question");
      if (action.criteria !== undefined) {
        if (market.legs && action.criteria !== market.criteria) throw new Error("Parlay criteria are fixed.");
        market.criteria = text(action.criteria, "Resolution criteria");
      }
      if (action.closeAt !== undefined) {
        const closeAt = instant(action.closeAt);
        if (market.legs?.some(leg => status(findMarket(state, leg.marketId), now) !== "open")) {
          throw new Error("Betting can't change after a leg closes.");
        }
        if (closeAt !== market.closeAt || market.earlyClosed) checkCreatorConflict(state, market, entry.adminId);
        market.closeAt = closeAt;
        if (action.closeAt <= now) throw new Error("Betting must close in the future.");
        market.earlyClosed = false;
      }
      if (action.decideAt !== undefined) market.decideAt = decisionInstant(action.decideAt);
      assertDecisionOrder(market.closeAt, market.decideAt);
      if (market.legs && (before.closeAt !== market.closeAt || before.decideAt !== (market.decideAt ?? null))) {
        assertParlayDates(market.legs.map(leg => findMarket(state, leg.marketId)), market.closeAt, market.decideAt);
      }
      if (action.excludedIds !== undefined) {
        market.excludedIds = marketExclusions(state, action.excludedIds, market);
      }
    }
    const after = fields();
    if (isDeepStrictEqual(before, after)) throw new Error("Market is unchanged");
    const changedTerms = before.question !== after.question || before.criteria !== after.criteria;
    const invalidatesQuotes = changedTerms
      || before.closeAt !== after.closeAt
      || before.earlyClosed !== after.earlyClosed
      || !isDeepStrictEqual(before.excludedIds, after.excludedIds);
    if (action.kind === "editMarket" && invalidatesQuotes) {
      const clamped = new Set<string>();
      for (const parlay of Object.values(state.markets)) {
        if (!parlay.legs?.some(leg => leg.marketId === market.id)) continue;
        if (isUnsettled(parlay) && Date.parse(after.closeAt) < Math.min(Date.parse(before.closeAt), Date.parse(parlay.closeAt))) {
          parlay.closeAt = after.closeAt;
          clamped.add(parlay.id);
        }
        if (clamped.has(parlay.id) || before.question !== after.question) {
          dependentChanges.push({ marketId: parlay.id, kind: "refresh" });
        }
      }
      for (const [quoteId, pending] of Object.entries(state.quotes)) {
        const quotedMarketId = pending.quote.marketId;
        const quotedMarket = getEntry(state.markets, quotedMarketId);
        if (quotedMarketId === market.id || clamped.has(quotedMarketId)
          || (changedTerms && quotedMarket && marketLinks(quotedMarket).some(link => link.marketId === market.id))) {
          delete state.quotes[quoteId];
        }
      }
    }
    appendAudit(state, { ...details, creatorConflictFallback }, before, after);
  }
  return view(market, now);
}

function auditPlayerFields(player: Player) {
  const { balance, allowancePeriodStart, bankruptcyCount, bankruptcyMonth, lastBankruptcy } = player;
  return { balance, allowancePeriodStart, bankruptcyCount, bankruptcyMonth, lastBankruptcy: {
    delta: lastBankruptcy?.delta ?? null, priorCount: lastBankruptcy?.priorCount ?? null,
    priorMonth: lastBankruptcy?.priorMonth ?? null, at: lastBankruptcy?.at ?? null,
    priorAt: lastBankruptcy?.priorAt ?? null, undone: lastBankruptcy?.undone ?? false,
  } };
}

function applyAdminAction(
  context: MarketChangeContext, action: AdminAction, adminId: string, requestId: string | undefined,
  isActiveMember: EngineOptions["isActiveMember"], config: Settings,
): Results[AdminAction["kind"]] {
  const { state, now } = context;
  const admins = state.admins ?? [];
  if (!admins.includes(adminId)) {
    if (action.kind !== "close" && action.kind !== "clearCreatorBetLock") throw new Error("Admin access required");
    if (!state.moderators?.includes(adminId)) throw new Error("Admin or moderator access required");
  }
  const reason = text(action.reason, "Reason").trim();
  if (reason.length > AUDIT_REASON_LIMIT) throw new Error(`Reason exceeds ${AUDIT_REASON_LIMIT} characters`);
  const { source, kind } = action;
  if (source !== "site" && source !== "slack") throw new Error("Invalid audit source");
  const entry = { adminId, action: kind, reason, source, requestId: text(requestId, "Request ID"), at: instant(now) };
  if ("marketId" in action) return applyAdminMarket(context, action, entry);
  if (kind === "setFeatureFlag") {
    const { flag, value } = action;
    if (!isFeatureFlagName(flag) || !isFeatureFlagValue(value)) throw new Error("Invalid feature flag");
    const before = state.featureFlags?.[flag] ?? "off";
    if (value === before) throw new Error("Flag is unchanged.");
    state.featureFlags = { ...state.featureFlags, [flag]: value };
    appendAudit(state, { ...entry, subject: flag }, { [flag]: before }, { [flag]: value });
    return value;
  }
  if (kind === "resetPlayer" || kind === "undoBankruptcy") {
    const player = getEntry(state.players, text(action.playerId, "Player ID"));
    if (!player) throw new Error("Player not found");
    const details = { ...entry, subject: action.playerId };
    const before = auditPlayerFields(player);
    if (kind === "undoBankruptcy") {
      const bankruptcy = player.lastBankruptcy;
      if (!bankruptcy || bankruptcy.undone || player.bankruptcyCount !== bankruptcy.priorCount + 1) {
        throw new Error("No recorded bankruptcy to undo");
      }
      player.balance = integer(player.balance - bankruptcy.delta, "Balance");
      player.bankruptcyCount = bankruptcy.priorCount;
      player.bankruptcyMonth = bankruptcy.priorMonth;
      bankruptcy.undone = true;
      appendAudit(state, details, before, auditPlayerFields(player));
    } else {
      const quotes = Object.entries(state.quotes).filter(([, pending]) => pending.quote.actorId === action.playerId);
      Object.assign(player, initialPlayer(allowancePeriodStart(now, config.allowancePeriod)));
      delete player.lastBankruptcy;
      const after = auditPlayerFields(player);
      if (!quotes.length && isDeepStrictEqual(before, after)) throw new Error("Player is unchanged");
      for (const [quoteId] of quotes) delete state.quotes[quoteId];
      appendAudit(state, details, { ...before, pendingQuotes: quotes.length }, { ...after, pendingQuotes: 0 });
    }
    appendEconomy(state, { at: entry.at, kind: "admin", amount: player.balance - before.balance, userId: action.playerId });
    return player;
  }
  if (kind === "adjustBalance") {
    const player = getEntry(state.players, text(action.playerId, "Player ID"));
    if (!player) throw new Error("Player not found");
    const delta = integer(action.delta, "Balance adjustment");
    if (delta === 0) throw new Error("Balance adjustment cannot be zero");
    const before = { balance: player.balance };
    const balance = integer(player.balance + delta, "Balance");
    if (Math.abs(balance) > ADMIN_BALANCE_LIMIT) throw new Error("Balance limit exceeded");
    player.balance = balance;
    appendEconomy(state, { at: entry.at, kind: "admin", amount: delta, userId: action.playerId });
    appendAudit(state, { ...entry, subject: action.playerId }, before, { balance: player.balance });
    return player;
  }

  const { userId, enabled } = action;
  if (kind === "setModerator") {
    if (!isAdminId(userId) || typeof enabled !== "boolean") {
      throw new Error("Invalid moderator change");
    }
    const moderators = state.moderators ?? [];
    const wasModerator = moderators.includes(userId);
    if (enabled === wasModerator) throw new Error("Moderator status is unchanged");
    state.moderators = enabled ? [...moderators, userId] : moderators.filter((id) => id !== userId);
    appendAudit(state, { ...entry, subject: userId }, { moderator: wasModerator }, { moderator: enabled });
    return state.moderators;
  }
  if (!isAdminId(userId) || typeof enabled !== "boolean") throw new Error("Invalid admin change");
  const wasAdmin = admins.includes(userId);
  if (enabled === wasAdmin) throw new Error("Admin status is unchanged");
  if (enabled && isActiveMember?.(userId) !== true) throw new Error("Admin must be a channel member");
  if (!enabled && admins.length === 1) throw new Error("Cannot remove the last admin");
  state.admins = enabled ? [...admins, userId] : admins.filter((id) => id !== userId);
  appendAudit(state, { ...entry, subject: userId }, { admin: wasAdmin }, { admin: enabled });
  return state.admins;
}

function changeAnnouncement(state: State, actorId: string, value: string | null, setAt: string, requestId?: string) {
  const next = typeof value === "string" ? value.trim() : value;
  if (next !== null && !isAnnouncementText(next)) {
    throw new Error(`Announcement must be 1 to ${ANNOUNCEMENT_TEXT_LIMIT} characters.`);
  }
  const before = state.announcement;
  if (next === (before?.text ?? null)) throw new Error("Announcement is unchanged.");
  if (next === null) delete state.announcement;
  else state.announcement = { id: randomBytes(16).toString("hex"), text: next, setAt, setBy: actorId };
  appendAudit(state, {
    adminId: actorId, action: "setAnnouncement", subject: "lobby", source: "slack", at: setAt,
    requestId: requestId === undefined ? undefined : text(requestId, "Request ID"),
  }, { id: before?.id ?? null, text: before?.text ?? null }, { id: state.announcement?.id ?? null, text: next });
}

function changePromos(state: State, actorId: string, promos: PromoSlide[], at: string, requestId?: string) {
  if (!isPromoList(promos)) throw new Error("Invalid promo slides.");
  const before = state.promos ?? [];
  const next = promos.map(({ kicker, headline, line }) => ({ kicker, headline, line }));
  if (next.length) state.promos = next;
  else delete state.promos;
  const auditSlides = (slides: PromoSlide[]) => ({ promos: slides.map(slide => JSON.stringify(slide)) });
  appendAudit(state, { adminId: actorId, action: "setPromos", subject: "lobby", source: "slack", at, requestId },
    auditSlides(before), auditSlides(next));
}

function recordPost(state: State, action: Extract<Action, { kind: "post" }>, now: number): MarketView {
  const market = findMarket(state, action.marketId);
  market.post = { channel: text(action.channel, "Post channel"), ts: text(action.ts, "Post timestamp") };
  return view(market, now);
}

function applyTradeUndo(state: State, plan: Omit<ReturnType<typeof planTradeUndo>, "preview">, at: string) {
  const { market, trades, players } = plan;
  const marketId = market.id;
  const undoId = randomUUID();
  for (const [userId, { position, balance, delta, fee }] of players) {
    position.costMicros = Object.fromEntries(Object.keys(position.shares).map(side => [side, "0"]));
    delete position.costShares;
    putEntry(market.positions, userId, position);
    state.players[userId].balance = balance;
    appendEconomy(state, { at, kind: "admin", amount: delta - fee, userId, marketId });
    if (fee > 0) appendEconomy(state, { at, kind: "buy", amount: fee, fee: true, userId, marketId });
  }
  for (const count of Object.values(plan.outstanding)) integer(count, "Outstanding shares", 0);
  market.outstanding = plan.outstanding;
  for (const trade of trades) trade.undoId = undoId;
  markUndoneFlags(state, marketId, trades, undoId);
  seedPositionCosts({ ...state, markets: { [marketId]: { ...market, positions: Object.fromEntries(
    Array.from(players, ([userId, change]) => [userId, change.position])) } } });
  return undoId;
}

function applyAction(
  context: ActionContext,
  action: Exclude<Action, AdminAction | EventAction | UndoTrades | SettleNow | SetResultPush | {
    kind: "setTheme" | "setAnnouncement" | "setPromos" | "setMarketNote" | "setResultDms";
  }>,
): Results[keyof Results] {
  const { state, player, actorId, now } = context;
  switch (action.kind) {
    case "create": return createMarket(context, action);
    case "post": return recordPost(state, action, now);
    case "close": {
      const market = findMarket(state, action.marketId);
      if (actorId !== market.creatorId) {
        if (context.isAdmin || state.moderators?.includes(actorId)) throw new Error("Reason is required");
        throw new Error("Only the creator, an admin, or a moderator can close this market.");
      }
      if (checkCreatorConflict(state, market, actorId, true)) {
        return applyAdminMarket(context, { kind: "close", marketId: market.id }, { action: "close", adminId: actorId, at: instant(now),
          reason: creatorFallbackReason, source: context.source ?? "slack",
          requestId: context.requestId ?? randomUUID() });
      }
      return closeMarket(context, market);
    }
    case "resolve":
    case "exclude":
    case "void": return applyMarketModeration(context, action);
    case "setArt": {
      const market = findMarket(state, action.marketId);
      if (actorId !== market.creatorId && !context.isAdmin) {
        throw new Error("Only the creator or an admin can change market art");
      }
      if (action.art === null) delete market.art;
      else {
        if (!isMarketArt(action.art)) throw new Error("Invalid market art");
        market.art = action.art;
      }
      return view(market, now);
    }
    case "quote": return quoteTrade(context, action);
    case "confirm": return confirmTrade(context, action.quoteId);
    case "bankrupt": return bankrupt(context);
    case "shopBuy": return shopBuy(context, action);
    case "balance": return { ...player, ...choiceHoldings(Object.values(state.markets).filter(isUnsettled), actorId) };
    case "market": return view(findMarket(state, action.marketId), now, state.trades, Object.values(state.markets));
    case "markets": return markets(state, now);
    case "positions": return positions(state, actorId, now);
    case "leaderboard": return leaderboard(state);
    default: throw new Error("Unknown engine action");
  }
}

const reads = new Set<Action["kind"]>(["balance", "market", "markets", "positions", "leaderboard"]);
const createRefusalLimit = 200;

function pruneCreateRefusals(interactions: State["interactions"], committedViewId?: string): void {
  const committedPrefix = committedViewId === undefined ? undefined : `${committedViewId}:`;
  const refusalIds: string[] = [];
  // Refusal keys include a hash, so the object keeps them in insertion order.
  for (const [id, interaction] of Object.entries(interactions)) {
    if (interaction.action !== "createRefusal") continue;
    if (committedPrefix !== undefined && id.startsWith(committedPrefix)) {
      delete interactions[id];
    } else {
      refusalIds.push(id);
    }
  }
  const overflow = refusalIds.length - createRefusalLimit;
  if (overflow > 0) {
    for (const id of refusalIds.slice(0, overflow)) delete interactions[id];
  }
}

function repriceUntradedParlays(state: State, now: number) {
  const traded = new Set(state.trades.map(trade => trade.marketId));
  const repriced: string[] = [];
  for (const market of Object.values(state.markets)) {
    if (!market.legs || market.openingGap !== undefined || status(market, now) !== "open"
      || Object.keys(market.positions).length || traded.has(market.id)) continue;
    const openingGap = openingGapForLegs(state, market.legs, market.liquidity, now);
    if (openingGap === undefined) {
      console.warn(`Skipped parlay ${market.id}: missing leg`);
      continue;
    }
    putEntry(state.markets, market.id, { ...market, openingGap });
    repriced.push(market.id);
  }
  return repriced;
}

export function openEngine(options: EngineOptions) {
  const config = settings(options);
  let botUserId = options.botUserId;
  const store = openStateStore(options.dataDir, options.writeState);
  let current: SiteState = store.state;
  function stateWithFinalLeagues(now: number): SiteState {
    let events: State["events"];
    let players = current.players;
    for (const event of Object.values(current.events ?? {})) {
      if (event.kind !== "league" || event.snapshot || now < leagueDeadline(event)) continue;
      const { snapshot } = leagueStandings(current, event, now);
      const final = { ...event, snapshot,
        ...(options.onLeagueFinal && !snapshot.incomplete && { podium: { leagueName: event.name } }) };
      if (!isEventRecord(final)) throw new Error("Invalid final league.");
      events ??= { ...current.events };
      putEntry(events, event.id, final);
      for (const { userId, place } of leaguePodium(final.snapshot)) {
        const player = getEntry(players, userId);
        if (!player) throw new Error(`Missing league player: ${userId}`);
        const trophy = { leagueId: event.id, leagueName: event.name, place, awardedAt: instant(now) };
        if (players === current.players) players = { ...players };
        putEntry(players, userId, { ...player, trophies: [...(player.trophies ?? []), trophy] });
      }
    }
    return events ? { ...current, events, players } : current;
  }

  function save(next: State, notices: TeamingNotice[] = [], dependents?: MarketDependentsNotice,
    settlements: MarketSettlementNotice[] = []) {
    const previousEvents = current.events;
    next.revision = integer((current.revision ?? 0) + 1, "State revision", 1);
    store.save(next);
    current = next;
    if (options.onLeagueFinal && next.events !== previousEvents && Object.values(next.events ?? {}).some(event =>
      event.podium && !getEntry(previousEvents ?? {}, event.id)?.podium)) {
      void Promise.resolve().then(options.onLeagueFinal).catch(error => console.error("League podium delivery failed", error));
    }
    for (const settlement of settlements) {
      try {
        const delivery = options.onMarketSettlement?.(settlement);
        delivery?.catch(error => console.error("Market settlement notification failed", error));
      } catch (error) {
        console.error("Market settlement notification failed", error);
      }
    }
    // Slack refreshes these posts by reading the installed state.
    if (dependents) {
      try {
        const delivery = options.onMarketDependents?.(dependents);
        delivery?.catch(error => console.error("Linked market notification failed", error));
      } catch (error) {
        console.error("Linked market notification failed", error);
      }
    }
    for (const notice of notices) {
      try {
        const delivery = options.onTeamingFlag?.(structuredClone(notice), findMarket(next, notice.flag.marketId).question);
        delivery?.catch(error => console.error("Teaming notification failed", error));
      } catch (error) {
        console.error("Teaming notification failed", error);
      }
    }
  }

  function saveLeaguePodium(event: EventRecord, podium: NonNullable<EventRecord["podium"]>) {
    const updated = { ...event, podium };
    if (!isEventRecord(updated)) throw new Error("Invalid league podium.");
    const events = { ...current.events };
    putEntry(events, event.id, updated);
    save({ ...current, events });
  }
  let repricedParlayIds: readonly string[];
  try {
    repricedParlayIds = repriceUntradedParlays(current, options.now());
    const seededCosts = seedPositionCosts(current);
    const backfillNeedsSave = backfillEventBadges(current);
    if (!current.admins?.length && options.adminIds?.length) {
      const admins = [...new Set(options.adminIds)];
      if (!isAdminIds(admins)) throw new Error("Invalid admin IDs");
      save({ ...current, admins });
    } else if (seededCosts.history + seededCosts.liquidation > 0 || repricedParlayIds.length > 0 || backfillNeedsSave) {
      save({ ...current });
    }
    if (repricedParlayIds.length > 0) {
      console.log(`Repriced ${repricedParlayIds.length} untraded parlays: ${repricedParlayIds.join(", ")}`);
    }
    if (seededCosts.history + seededCosts.liquidation > 0) {
      console.log(`Seeded position costs: ${seededCosts.history} from trades, ${seededCosts.liquidation} from liquidation value`);
    }
  } catch (error) {
    store.close();
    throw error;
  }

  function adminIds(): readonly string[] {
    store.assertAvailable();
    return [...(current.admins ?? [])];
  }

  function moderatorIds(): readonly string[] {
    store.assertAvailable();
    return [...(current.moderators ?? [])];
  }

  function publicTitle(state: State, playerId: string): string | undefined {
    if (!showsPublicTitles(state)) return undefined;
    const player = getEntry(state.players, playerId);
    return player && resolveFlair(player, config.equipmentCatalog.values()).title?.label;
  }

  function notifyPublicTitlesChanged(actorId: string, playerId?: string) {
    const failed = (error: unknown) => console.error("Market title refresh failed", error);
    try {
      options.onPublicTitlesChanged?.(actorId, playerId)?.catch(failed);
    } catch (error) {
      failed(error);
    }
  }

  function siteManageAuditIndex(interactionId: string) {
    return current.auditLog?.findIndex(entry => entry.source === "site"
      && (entry.action === "editMarket" || entry.action === "reopenMarket" || entry.action === "clearCreatorBetLock"
        || entry.action === "deleteMarket" || entry.action === "undoTrades" || entry.action === "settleNow" || entry.action === "setFeatureFlag")
      && entry.requestId?.startsWith(`${interactionId}:`)) ?? -1;
  }

  function getReplay(actorId: string, action: Action["kind"] | "createRefusal", interactionId: string, digest?: string) {
    text(interactionId, "Interaction ID");
    const prior = getEntry(current.interactions, interactionId);
    if (prior) {
      if (action === "shopBuy" && (prior.actorId !== actorId || prior.action !== action || prior.digest !== digest)) {
        throw new ShopRequestConflict();
      }
      if (!isKnownInteractionAction(prior.action)) throw new Error("That request was already handled.");
      if (prior.actorId !== actorId || prior.action !== action) throw new Error("Interaction ID already used");
    }
    return prior;
  }

  return {
    adminIds,
    moderatorIds,
    repricedParlayIds,
    removeExpiredResultPush(userId: string, expired: ResultPushSubscription) {
      store.assertAvailable();
      const subscriptions = getEntry(current.players, userId)?.notifications?.resultPush;
      if (!subscriptions?.some(subscription => isDeepStrictEqual(subscription, expired))) return;
      const state = structuredClone(current);
      const player = state.players[userId];
      player.notifications = { ...player.notifications,
        resultPush: subscriptions.filter(subscription => !isDeepStrictEqual(subscription, expired)) };
      save(state);
    },
    hasBankruptcyReplay(actorId: string, interactionId: string) {
      store.assertAvailable();
      return getReplay(actorId, "bankrupt", interactionId) !== undefined;
    },
    bankruptcyPartners(actorId: string, resetAt: string) {
      store.assertAvailable();
      return bankruptcyPartners(current, actorId, resetAt);
    },
    readPromos(): PromoSlide[] {
      store.assertAvailable();
      return structuredClone(current.promos ?? []);
    },
    setBotUserId(id: string): void {
      store.assertAvailable();
      if (!isAdminId(id)) throw new Error("Invalid bot user ID");
      if (current.botUserId !== id) save({ ...current, botUserId: id });
      botUserId = id;
    },
    saveFinalLeagues(): void {
      store.assertAvailable();
      const state = stateWithFinalLeagues(options.now());
      if (state !== current) save(state);
    },
    pendingLeaguePodiums(): string[] {
      store.assertAvailable();
      return Object.values(current.events ?? {}).flatMap(event =>
        event.podium && !event.podium.attemptedAt && !event.snapshot?.incomplete ? [event.id] : []);
    },
    claimLeaguePodium(id: string) {
      store.assertAvailable();
      const event = getEntry(current.events ?? {}, id);
      if (!event?.snapshot || event.snapshot.incomplete || !event.podium || event.podium.attemptedAt) return;
      const now = options.now();
      if (event.podium.retryAt && now < Date.parse(event.podium.retryAt)) return;
      // Save before sending because Slack can accept a post whose response never reaches us.
      saveLeaguePodium(event, { leagueName: event.podium.leagueName, attemptedAt: instant(now) });
      return { leagueName: event.podium.leagueName, rows: leaguePodium(event.snapshot) };
    },
    finishLeaguePodiumAttempt(id: string, post: NonNullable<Market["post"]> | null, retryAfterSeconds = 0) {
      store.assertAvailable();
      const event = getEntry(current.events ?? {}, id);
      if (!event?.podium?.attemptedAt || event.podium.post) throw new Error("League podium has no pending post receipt.");
      const retryAt = new Date(options.now() + retryAfterSeconds * 1000);
      saveLeaguePodium(event, post ? { ...event.podium, post } : {
        leagueName: event.podium.leagueName,
        ...(retryAfterSeconds > 0 && Number.isFinite(retryAt.getTime()) && { retryAt: retryAt.toISOString() }),
      });
    },
    logEconomyWeek(log: (line: string) => void): void {
      const now = options.now();
      if (new Date(now).getUTCDay() !== 1) return;
      store.assertAvailable();
      const start = economyWeekStart(now) - economyWeekMs;
      const week = instant(start);
      if (current.economyLoggedWeek !== undefined && current.economyLoggedWeek >= week) return;
      const [summary] = economyWeeks(current, start, 1);
      const by = economyReportKinds.flatMap(kind => {
        const totals = summary.byKind.get(kind);
        return totals ? [`${kind}:${totals.created + totals.destroyed}`] : [];
      });
      const line = `economy week=${week.slice(0, 10)} supply=${creditSupply(current)} created=+${summary.created} destroyed=-${-summary.destroyed} by=${by.join(",")}`;
      save({ ...current, economyLoggedWeek: week });
      log(line);
    },
    dailyMarketState(): NonNullable<State["dailyMarket"]> {
      store.assertAvailable();
      return structuredClone(current.dailyMarket ?? { notedChannels: [] });
    },
    saveDailyMarket(dailyMarket: NonNullable<State["dailyMarket"]>): void {
      store.assertAvailable();
      save({ ...current, dailyMarket: structuredClone(dailyMarket) });
    },
    /** Questions of live markets still awaiting settlement, including ones closed for betting. */
    unsettledMarketQuestions(): string[] {
      store.assertAvailable();
      return Object.values(current.markets).filter((market) => isUnsettled(market) && !market.deletedAt)
        .map((market) => market.question);
    },
    readCreateOutcome(actorId: string, interactionId: string, refusalId: string): MarketView | string | undefined {
      store.assertAvailable();
      // Older state can still hold refusals from before a corrected submission committed.
      return structuredClone(getReplay(actorId, "create", interactionId)?.result
        ?? getReplay(actorId, "createRefusal", refusalId)?.result) as MarketView | string | undefined;
    },
    readSiteCreate(actorId: string, interactionId: string, digest: string) {
      store.assertAvailable();
      const prior = getEntry(current.interactions, interactionId);
      if (!prior) return;
      if (prior.action !== "create" || prior.actorId !== actorId || prior.digest !== digest) return { conflict: true } as const;
      return { result: structuredClone(prior.result) as MarketView, announcementFailed: prior.announcementFailed };
    },
    readSiteManage(actorId: string, interactionId: string, digest: string) {
      store.assertAvailable();
      const prior = getEntry(current.interactions, interactionId);
      if (!prior) {
        const entry = current.auditLog?.[siteManageAuditIndex(interactionId)];
        if (!entry) return;
        const key = `${interactionId}:${digest}`;
        const announcementFailed = entry.requestId === `${key}:failed`;
        if (entry.adminId !== actorId || (!announcementFailed && entry.requestId !== key)) return { conflict: true } as const;
        return { announcementFailed };
      }
      if (prior.actorId !== actorId || prior.digest !== digest) return { conflict: true } as const;
      return { announcementFailed: prior.announcementFailed ?? false };
    },
    sitePlayerAdmin(actorId: string, interactionId: string, digest: string, action: SitePlayerAction, targetIsMember = false) {
      store.assertAvailable();
      if (!adminIds().includes(actorId)) throw new Error("Admin access required");
      const prior = getEntry(current.interactions, interactionId);
      if (prior) {
        return prior.action === "sitePlayerAdmin" && prior.actorId === actorId && prior.digest === digest
          ? undefined : { conflict: true } as const;
      }
      if (siteManageAuditIndex(interactionId) !== -1) return { conflict: true } as const;
      if (action.kind === "adjustBalance" && getEntry(current.players, action.playerId)?.balance !== action.expectedBalance) {
        throw new Error("Balance changed. Review again.");
      }
      const state = structuredClone(current);
      const context = { state, now: options.now(), dependentChanges: [], settlementNotices: [] };
      applyAdminAction(context, { ...action, source: "site" }, actorId, interactionId, () => targetIsMember, config);
      putEntry(state.interactions, interactionId, { actorId, action: "sitePlayerAdmin", result: null, digest });
      save(state);
    },
    recordSiteAnnouncementFailure(interactionId: string): void {
      store.assertAvailable();
      const prior = getEntry(current.interactions, interactionId);
      if (!prior) {
        const auditLog = current.auditLog?.slice();
        const index = siteManageAuditIndex(interactionId);
        const entry = auditLog?.[index];
        if (!auditLog || !entry?.requestId) throw new Error("Missing site action outcome");
        auditLog[index] = { ...entry, requestId: `${entry.requestId}:failed` };
        save({ ...current, auditLog });
        return;
      }
      if (!prior.digest) throw new Error("Missing site action outcome");
      const state = { ...current, interactions: { ...current.interactions } };
      putEntry(state.interactions, interactionId, { ...prior, announcementFailed: true });
      save(state);
    },
    recordCreateRefusal(actorId: string, refusalId: string, refusal: string): void {
      store.assertAvailable();
      if (getReplay(actorId, "createRefusal", refusalId)) return;
      const state = { ...current, interactions: { ...current.interactions } };
      putEntry(state.interactions, refusalId, { actorId, action: "createRefusal", result: refusal });
      pruneCreateRefusals(state.interactions);
      save(state);
    },
    checkCreate(actorId: string, input: Creation, interactionId: string): void {
      store.assertAvailable();
      text(actorId, "Acting user ID");
      if (!getReplay(actorId, "create", interactionId)) {
        validateCreation({ state: current, config, actorId, now: options.now() }, input, botUserId !== undefined && actorId === botUserId);
      }
    },
    auditTaste(action: TasteAuditAction, question: string, reason: string): void {
      store.assertAvailable();
      const state = { ...current, auditLog: [...(current.auditLog ?? [])] };
      appendAudit(state, {
        adminId: "UTASTEJUDGE", action, subject: "tasteJudge", reason, source: "slack", at: instant(options.now()),
      }, { question: null }, { question });
      save(state);
    },
    playerIds(): string[] {
      store.assertAvailable();
      return Object.keys(current.players);
    },
    readBalance(actorId: string) {
      store.assertAvailable();
      return { player: structuredClone(getEntry(current.players, actorId) ?? null), revision: current.revision ?? 0 };
    },
    acknowledgeNotes(actorId: string, noteId: number) {
      store.assertAvailable();
      integer(noteId, "Patch note ID", 1);
      const existing = getEntry(current.players, actorId);
      if (!existing || (existing.notesSeen ?? 0) >= noteId) return;
      const players = { ...current.players };
      putEntry(players, actorId, { ...existing, notesSeen: noteId });
      save({ ...current, players });
    },
    readMarket(marketId: string, includeDeleted = false): MarketView {
      store.assertAvailable();
      const now = options.now();
      instant(now);
      return structuredClone(view(findMarket(current, marketId, includeDeleted), now, current.trades, Object.values(current.markets)));
    },
    readPublicTitle(playerId: string): string | undefined {
      store.assertAvailable();
      return publicTitle(current, playerId);
    },
    readMarketPostIds(inFlight: Iterable<string>, playerId?: string): string[] {
      store.assertAvailable();
      const pending = new Set(inFlight);
      return Object.values(current.markets).flatMap(market => {
        if (!market.post && !pending.has(market.id)) return [];
        if (playerId !== undefined) {
          if (market.deletedAt || market.settlement?.status === "voided") return [];
          if (market.creatorId !== playerId && !market.excludedIds.includes(playerId)) return [];
        }
        return [market.id];
      });
    },
    readMarketQuestion(marketId: string): string | undefined {
      store.assertAvailable();
      const market = getEntry(current.markets, marketId);
      return market?.deletedAt ? undefined : market?.question;
    },
    readLiveEvents(): Pick<EventRecord, "id" | "name" | "kind">[] {
      store.assertAvailable();
      const now = options.now();
      return Object.values(current.events ?? {}).filter(event => event.kind === "event" && !isEventEnded(event, now))
        .map(({ id, name, kind }) => ({ id, name, kind }));
    },
    readLinkedMarkets(links: readonly MarketLink[]): Record<string, Pick<Market, "question" | "settlement">> {
      store.assertAvailable();
      return Object.fromEntries(links.flatMap(({ marketId }) => {
        const market = getEntry(current.markets, marketId);
        return market && !market.deletedAt ? [[marketId, { question: market.question, settlement: structuredClone(market.settlement) }]] : [];
      }));
    },
    hasMarketDependents(marketId: string): boolean {
      store.assertAvailable();
      return activeMarketDependents(Object.values(current.markets), marketId).length > 0;
    },
    checkResolve(actorId: string, marketId: string): MarketView {
      store.assertAvailable();
      const market = findMarket(current, marketId);
      const now = options.now();
      assertCanResolveMarket(actorId, adminIds().includes(actorId) || moderatorIds().includes(actorId), market);
      if (market.legs) assertMarketReadyToResolve(current, market, now);
      checkCreatorConflict(current, market, actorId, true);
      assertMarketReadyToResolve(current, market, now);
      return structuredClone(view(market, now, current.trades));
    },
    themeStatus(): { name: string | undefined; source: "calendar" | "override" } {
      store.assertAvailable();
      return {
        name: activeTheme(options.now(), current.themeOverride)?.name,
        source: current.themeOverride === undefined ? "calendar" : "override",
      };
    },
    // The result is stored in the same save as the trade, so a retry after a crash never trades twice.
    siteTrade(actorId: string, requestId: string, digest: string, action: SiteTrade): (SiteReply & { replayed: boolean }) | { status: 409 } {
      store.assertAvailable();
      text(actorId, "Acting user ID");
      const prior = getEntry(current.siteRequests ?? {}, requestId);
      if (prior) {
        if (prior.actorId !== actorId || prior.digest !== digest) return { status: 409 };
        return { ...structuredClone({ status: prior.status, body: prior.body }) as SiteReply, replayed: true };
      }
      const now = options.now();
      const at = instant(now);
      const revision = integer((current.revision ?? 0) + 1, "State revision", 1);
      const beforeTrade = stateWithFinalLeagues(now);
      let state = structuredClone(beforeTrade);
      let reply: SiteReply;
      const teamingNotices: TeamingNotice[] = [];
      try {
        const { player } = preparePlayer(state, actorId, now, config);
        const result = applyAction({ state, config, actorId, isAdmin: adminIds().includes(actorId), player, now,
          teamingNotices, dependentChanges: [], settlementNotices: [] }, action);
        reply = { status: 200, body: action.kind === "quote"
          ? { kind: "quoted", quote: result as Quote, revision } : { ...result as Results["confirm"], revision } };
      } catch (error) {
        // Engine refusals are plain Errors; a TypeError or a storage error is a defect and stays a 500.
        if (!(error instanceof Error) || Object.getPrototypeOf(error) !== Error.prototype) throw error;
        state = structuredClone(beforeTrade);
        reply = { status: 422, body: { kind: "refused", text: error.message.slice(0, 256) } };
      }
      const horizon = now - siteRequestHorizonMs;
      const kept = Object.entries(state.siteRequests ?? {})
        .filter(([, record]) => Date.parse(record.at) >= horizon)
        .sort(([, left], [, right]) => Date.parse(left.at) - Date.parse(right.at));
      state.siteRequests = Object.fromEntries(kept.slice(Math.max(0, kept.length - config.siteRequestLimit + 1)));
      putEntry(state.siteRequests, requestId, { ...reply, actorId, digest, at });
      save(state, reply.status === 200 ? teamingNotices : []);
      return { ...structuredClone(reply), replayed: false };
    },
    act<TAction extends Action>(actorId: string, action: TAction, interactionId?: string, digest?: string): Results[TAction["kind"]] {
      store.assertAvailable();
      text(actorId, "Acting user ID");
      if (action.kind === "settleNow") {
        if (!adminIds().includes(actorId) && !moderatorIds().includes(actorId)) throw new Error("Admin or moderator access required.");
        const { marketId, winner, eventAt, preview } = action;
        const now = options.now();
        const requestId = interactionId && digest !== undefined ? `${interactionId}:${digest}` : interactionId ?? randomUUID();
        if (interactionId) {
          const prior = digest === undefined
            ? current.auditLog?.find(entry => entry.action === "settleNow" && entry.requestId === requestId)
            : current.auditLog?.[siteManageAuditIndex(interactionId)];
          if (prior) {
            if (prior.action !== "settleNow" || prior.adminId !== actorId || prior.subject !== marketId
              || (prior.requestId !== requestId && prior.requestId !== `${requestId}:failed`)) throw new Error("Interaction ID already used");
            return structuredClone(view(findMarket(current, marketId, true), now)) as Results[TAction["kind"]];
          }
        }
        const state = structuredClone(stateWithFinalLeagues(now));
        const market = findMarket(state, marketId);
        const fallback = checkCreatorConflict(state, market, actorId, true);
        const plan = planSettleNow(state, marketId, winner, eventAt, now);
        if (preview !== plan.preview) throw new Error("Trades or balances changed. Review again.");
        if (plan.conflicts.length) throw new Error(plan.conflicts.join(" "));
        const fields = { eventAt: null, refundedTrades: 0, refundedPlayers: 0, undoId: null };
        const before = { ...auditMarketFields(market, true), ...fields };
        const at = instant(now);
        const undoId = plan.trades.length ? applyTradeUndo(state, plan, at) : null;
        const context: MarketChangeContext = { state, now, dependentChanges: [], settlementNotices: [] };
        if (status(market, now) === "open") closeMarket(context, market);
        const payout = summarizePayout(market, winner);
        const result = payMarket(context, market, winner);
        const details = { adminId: actorId, source: digest === undefined ? "slack" : "site", requestId, at } as const;
        appendAudit(state, { ...details, subject: marketId, action: action.kind, payout,
          reason: fallback ? creatorFallbackReason : "Settle as of the event time" }, before,
        { ...auditMarketFields(market, true), eventAt, refundedTrades: plan.trades.length, refundedPlayers: plan.players.size, undoId });
        reconcileDependents(context, market, details);
        const changes = [...new Map(context.dependentChanges.map(change => [change.marketId, change])).values()];
        save(state, [], changes.length ? { actorId, parentId: marketId, changes } : undefined, context.settlementNotices);
        if (undoId) {
          try {
            const delivery = options.onSettleNowRefund?.(eventAt, market.question,
              new Map(Array.from(plan.players, ([userId, { delta }]) => [userId, delta])));
            delivery?.catch(error => console.error("Settlement refund notification failed", error));
          } catch (error) {
            console.error("Settlement refund notification failed", error);
          }
        }
        return structuredClone(result) as Results[TAction["kind"]];
      }
      if (action.kind === "undoTrades") {
        if (!adminIds().includes(actorId) && !moderatorIds().includes(actorId)) throw new Error("Admin or moderator access required.");
        const { marketId, startAt, endAt, preview } = action;
        const now = options.now();
        if (Date.parse(endAt) >= now) throw new Error("Pick a window that has already ended.");
        const state = structuredClone(stateWithFinalLeagues(now));
        const plan = planTradeUndo(state, marketId, action);
        if (preview !== undefined && preview !== plan.preview) throw new Error("Trades or balances changed. Review again.");
        if (plan.conflicts.length) throw new Error(plan.conflicts.join(" "));
        const { market, trades, players } = plan;
        const at = instant(now);
        const undoId = applyTradeUndo(state, plan, at);
        appendAudit(state, {
          action: action.kind, adminId: actorId, subject: marketId, source: "site", at, reason: "Undo trades in window",
          requestId: interactionId && digest ? `${interactionId}:${digest}` : interactionId ?? undoId,
        }, { startAt: null, endAt: null, trades: 0, players: 0, undoId: null },
        { startAt, endAt, trades: trades.length, players: players.size, undoId });
        save(state);
        try {
          const delivery = options.onTradeUndo?.({ startAt, endAt }, market.question,
            new Map(Array.from(players, ([userId, { delta }]) => [userId, delta])));
          delivery?.catch(error => console.error("Trade undo notification failed", error));
        } catch (error) {
          console.error("Trade undo notification failed", error);
        }
        return view(market, now) as Results[TAction["kind"]];
      }
      const actionKind = action.kind;
      const eventAction = actionKind === "createEvent" || actionKind === "updateEvent" || actionKind === "setMarketEvent";
      const adminAction = actionKind === "adjustBalance" || actionKind === "setAdmin" || actionKind === "editMarket" || actionKind === "setFeatureFlag"
        || actionKind === "setModerator" || actionKind === "reopenMarket" || actionKind === "clearCreatorBetLock"
        || actionKind === "undoBankruptcy" || actionKind === "resetPlayer" || actionKind === "deleteMarket"
        || (actionKind === "close" && ("reason" in action || "source" in action));
      const siteClose = actionKind === "close" && digest !== undefined;
      if (actionKind === "shopBuy" && (!interactionId?.startsWith("site:shopBuy:") || !digest || !/^[0-9a-f]{64}$/.test(digest))) {
        throw new Error("Shop purchases require a site request.");
      }
      const recordInteraction = interactionId !== undefined && (siteClose || (!adminAction && actionKind !== "setArt"
        && actionKind !== "setTheme" && actionKind !== "setAnnouncement" && actionKind !== "setPromos" && actionKind !== "equip"));
      if (actionKind === "setTheme" && !adminIds().includes(actorId)) {
        throw new Error("Only an admin can change the theme.");
      }
      if (actionKind === "setPromos") {
        if (!adminIds().includes(actorId)) throw new Error("Only an admin can manage promo slides.");
        if (interactionId !== undefined) {
          text(interactionId, "Interaction ID");
          if (current.auditLog?.some(entry => entry.action === actionKind &&
            entry.adminId === actorId && entry.requestId === interactionId)) return null as Results[TAction["kind"]];
        }
      }
      if (recordInteraction) {
        const prior = getReplay(actorId, actionKind, interactionId, digest);
        if (prior) {
          if (eventAction && prior.digest !== digest) throw new Error("Interaction ID already used");
          return structuredClone(prior.result) as Results[TAction["kind"]];
        }
      }
      if ((actionKind === "shopBuy" || actionKind === "equip") && !canSeeCosmetics(current, actorId)) {
        throw new Error("Shop unavailable.");
      }

      const now = options.now();
      const at = instant(now);
      const state = structuredClone(stateWithFinalLeagues(now));
      let changed = false;
      let result: Results[keyof Results];
      const teamingNotices: TeamingNotice[] = [];
      const dependentChanges: DependentChange[] = [];
      const settlementNotices: MarketSettlementNotice[] = [];
      const marketChanges = { state, now, dependentChanges, settlementNotices };
      if (action.kind === "setTheme") {
        if (action.selection === "auto") delete state.themeOverride;
        else if (isThemeOverride(action.selection)) state.themeOverride = action.selection;
        else throw new Error(`Unknown theme.\n${themeOptions}`);
        result = null;
      } else if (action.kind === "setAnnouncement") {
        if (!adminIds().includes(actorId)) throw new Error("Only an admin can change the announcement.");
        changeAnnouncement(state, actorId, action.text, at, interactionId);
        result = null;
      } else if (action.kind === "setPromos") {
        changePromos(state, actorId, action.promos, at, interactionId);
        result = null;
      } else if (action.kind === "setResultDms") {
        if (typeof action.enabled !== "boolean") throw new Error("Select on or off.");
        const existing = getEntry(state.players, actorId);
        const player = existing ?? (action.enabled ? preparePlayer(state, actorId, now, config).player : undefined);
        if (player) player.notifications = { ...player.notifications, resultDms: action.enabled };
        result = null;
      } else if (action.kind === "setResultPush") {
        const { endpoint, keys } = action;
        if (keys ? !isResultPushEndpoint(endpoint) || !isResultPushKeys(keys)
          : endpoint !== null && !isResultPushEndpoint(endpoint)) {
          throw new Error("Invalid phone subscription.");
        }
        const existing = getEntry(state.players, actorId);
        const subscriptions = endpoint === null ? []
          : (existing?.notifications?.resultPush ?? []).filter(subscription => subscription.endpoint !== endpoint);
        if (keys) {
          if (subscriptions.length >= resultPushDeviceLimit) throw new Error("Too many devices.");
          for (const [userId, player] of Object.entries(state.players)) {
            const previous = player.notifications?.resultPush;
            if (userId !== actorId && previous?.some(subscription => subscription.endpoint === endpoint)) {
              player.notifications = { ...player.notifications, resultPush: previous.filter(subscription => subscription.endpoint !== endpoint) };
            }
          }
          subscriptions.push({ endpoint, keys });
        }
        const player = existing ?? (keys ? preparePlayer(state, actorId, now, config).player : undefined);
        if (player) player.notifications = { ...player.notifications, resultPush: subscriptions };
        result = null;
      } else if (action.kind === "setMarketNote") {
        result = setMarketNote(state, action, { actorId, now, requestId: interactionId,
          staff: adminIds().includes(actorId) || moderatorIds().includes(actorId), source: digest === undefined ? "slack" : "site" });
      } else if (eventAction) {
        const staff = adminIds().includes(actorId) || moderatorIds().includes(actorId);
        if (!staff) assertPlayerEventAction(state, action, actorId);
        result = applyEventAction(state, action, { action: actionKind, adminId: actorId, at,
          requestId: interactionId, source: digest === undefined ? "slack" : "site" }, now, staff);
      } else if (adminAction) {
        const auditRequestId = interactionId && digest && (actionKind === "editMarket" || actionKind === "reopenMarket"
          || actionKind === "clearCreatorBetLock" || actionKind === "deleteMarket" || actionKind === "setFeatureFlag")
          ? `${interactionId}:${digest}` : interactionId;
        result = applyAdminAction(marketChanges, action, actorId, auditRequestId, options.isActiveMember, config);
      } else if (actorId === botUserId) {
        if (action.kind === "create") result = createMarket({ state, actorId, config, now }, action, true);
        else if (action.kind === "post") result = recordPost(state, action, now);
        else throw new Error("Unsupported bot action");
      } else if (action.kind === "equip") {
        changed = equip(getEntry(state.players, actorId), config.equipmentCatalog, action);
        result = null;
      } else {
        const prepared = preparePlayer(state, actorId, now, config);
        changed = prepared.changed;
        result = applyAction({ ...marketChanges, config, actorId, isAdmin: adminIds().includes(actorId), player: prepared.player,
          teamingNotices, requestId: interactionId, source: digest === undefined ? undefined : "site" }, action);
      }
      if (recordInteraction) {
        putEntry(state.interactions, interactionId, { actorId, action: actionKind, result: structuredClone(result), ...(digest === undefined ? {} : { digest }) });
        if (actionKind === "create") pruneCreateRefusals(state.interactions, interactionId);
      }
      if (changed || recordInteraction || (actionKind !== "equip" && !reads.has(actionKind))) {
        const dependents = "marketId" in action && dependentChanges.length > 0
          ? { actorId, parentId: action.marketId, changes: dependentChanges }
          : undefined;
        const visibilityChanged = actionKind === "setFeatureFlag" && showsPublicTitles(current) !== showsPublicTitles(state);
        const titleChanged = action.kind === "equip" && action.slot === "title" &&
          publicTitle(current, actorId) !== publicTitle(state, actorId);
        save(state, teamingNotices, dependents, settlementNotices);
        if (visibilityChanged) notifyPublicTitlesChanged(actorId);
        if (titleChanged) notifyPublicTitlesChanged(actorId, actorId);
      }
      return structuredClone(result) as Results[TAction["kind"]];
    },
    [Symbol.dispose](): void {
      store.close();
    },
  };
}
