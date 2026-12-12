import { createHash, createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { BlockList, isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";
import { isResolvedSettlement, isResultPushEndpoint, isResultPushKeys } from "@monyo-markets/contract";
import { isExcludedIds, isMarketId, isMarketLink, isParlayLegs, isScoreDays } from "@monyo-markets/contract";
import { AUDIT_REASON_LIMIT, isAdminId, isFeatureFlagName, isFeatureFlagValue, isShopItemId, isShopPrice, isShopSlot, isTradeWindow, isUtcDate } from "@monyo-markets/contract";
import type { Player, ShopAction, ShopPurchase } from "@monyo-markets/contract";
import type { Action as EngineAction, SiteManage, SiteReply, SiteTrade } from "../engine/index.ts";
import { UnconfirmedSaveError } from "../storage/index.ts";

const maxBody = 1024;
const maxCreateBody = 12_288;
const maxAge = 30_000;
const futureSkew = 3_000;
const replayLimit = 2000;
const path = "/action";

type Config = { secret: string; port: number; host?: string };
type Create = Extract<EngineAction, { kind: "create" }>;
type Created = { kind: "created"; marketId: string; revision: number; announcementFailed: boolean };
type EventCreated = { kind: "eventCreated"; eventId: string; revision: number };
type Updated = { kind: "updated"; revision: number; announcementFailed: boolean };
type Bankrupt = { kind: "bankrupt" };
type AcknowledgeNotes = { kind: "acknowledgeNotes"; noteId: number };
type Reset = Updated & { balance: number };
type Balance = { player: Player | null; revision: number };
type ShopOutcome = ({ kind: "purchased" } & ShopPurchase) | { kind: "equipped" }
  | { kind: "priceChanged"; price: number; text: string };
type Result = ({ kind: "ok" } & Balance) | SiteReply["body"] | Created | EventCreated | Updated | Reset | ShopOutcome
  | { kind: "notesAcknowledged" } | { kind: "refused"; text: string };
type Base = { actorId: string; requestId: string; at: number };
type Action = Base & ({ kind: "balance" } | SiteTrade | Create | SiteManage | Bankrupt | AcknowledgeNotes | ShopAction);

type Services = {
  now: () => number;
  startedAt: number;
  checkMember: (actorId: string) => Promise<"member" | "absent" | "unavailable">;
  readBalance: (actorId: string) => Balance;
  acknowledgeNotes?: (actorId: string, noteId: number) => void;
  create?: (actorId: string, requestId: string, digest: string, action: Create) => Promise<Created | string | { conflict: true }>;
  manage?: (actorId: string, requestId: string, digest: string, action: SiteManage) =>
    Promise<EventCreated | Updated | string | { conflict: true }>;
  bankrupt?: (actorId: string, requestId: string, digest: string) => Promise<Reset | string | { conflict: true }>;
  shop?: (actorId: string, requestId: string, digest: string, action: ShopAction) => ShopOutcome | string | { conflict: true };
  trade: (actorId: string, requestId: string, digest: string, action: SiteTrade) => SiteReply | { status: 409 };
};

export function actionConfig(env: NodeJS.ProcessEnv): Config | undefined {
  const secret = env.ACTION_SECRET?.trim();
  const port = env.ACTION_PORT?.trim();
  const sessionSecret = env.SESSION_SECRET?.trim();
  if (secret === undefined && port === undefined) return;
  if (!secret || Buffer.byteLength(secret) < 32 || secret === sessionSecret) {
    throw new Error("ACTION_SECRET must be at least 32 bytes and distinct from SESSION_SECRET");
  }
  if (!port || !/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65_535) {
    throw new Error("ACTION_PORT must be a valid port");
  }
  const subnet = env.ACTION_BIND_SUBNET;
  if (subnet === undefined) return { secret, port: Number(port) };
  const [network, prefix] = subnet.split("/");
  if (!isIPv4(network) || !/^\d{1,2}$/.test(prefix ?? "") ||
      Number(prefix) > 32 || subnet !== `${network}/${prefix}`) {
    throw new Error("ACTION_BIND_SUBNET must be an IPv4 CIDR.");
  }
  const range = new BlockList();
  range.addSubnet(network, Number(prefix), "ipv4");
  const matches = Object.values(networkInterfaces()).flat().filter(
    address => address?.family === "IPv4" && range.check(address.address, "ipv4"),
  );
  const host = matches.length === 1 ? matches[0]?.address : undefined;
  if (!host) throw new Error("ACTION_BIND_SUBNET must match one local address.");
  return { secret, port: Number(port), host };
}

function signed(request: IncomingMessage, body: Buffer, key: Buffer) {
  const signature = request.headers["x-action-signature"];
  if (typeof signature !== "string" || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", key).update(`v1\n${request.method}\n${request.url}\n`).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const eventFields = ["eventKind", "name", "description", "startsAt", "endsAt"] as const;
const payloadFields = {
  acknowledgeNotes: ["noteId"],
  setResultDms: ["enabled"],
  setResultPush: ["endpoint", "keys"],
  bankrupt: [],
  shopBuy: ["itemId", "expectedPrice"],
  equip: ["slot", "itemId"],
  balance: [], quote: ["marketId", "trade", "side", "amount"], confirm: ["quoteId"],
  clearCreatorBetLock: ["marketId", "reason"],
  setMarketNote: ["marketId", "text"],
  createEvent: eventFields,
  updateEvent: ["eventId", ...eventFields],
  setMarketEvent: ["marketId", "eventId"],
  close: ["marketId", "reason"], resolve: ["marketId", "winner"], void: ["marketId"], exclude: ["marketId", "excludedIds"],
  adjustBalance: ["playerId", "delta", "expectedBalance", "reason"],
  undoBankruptcy: ["playerId", "reason"], resetPlayer: ["playerId", "reason"],
  setAdmin: ["userId", "enabled", "reason"], setModerator: ["userId", "enabled", "reason"],
  setFeatureFlag: ["flag", "value", "reason"],
  editMarket: ["marketId", "reason", "question", "criteria", "closeAt", "decideAt"],
  undoTrades: ["marketId", "startAt", "endAt", "preview"],
  settleNow: ["marketId", "winner", "eventAt", "preview"],
  reopenMarket: ["marketId", "reason", "expectedSettlement"],
  deleteMarket: ["marketId", "reason"],
  create: ["question", "criteria", "closeAt", "decideAt", "marketKind", "choices", "excludedIds"],
} as const;

function management(action: Action): SiteManage | undefined {
  switch (action.kind) {
    case "setResultDms": return { kind: action.kind, enabled: action.enabled };
    case "setResultPush": return action.keys
      ? { kind: action.kind, endpoint: action.endpoint, keys: { p256dh: action.keys.p256dh, auth: action.keys.auth } }
      : { kind: action.kind, endpoint: action.endpoint, keys: null };
    case "undoTrades": {
      const { kind, marketId, startAt, endAt, preview } = action;
      return { kind, marketId, startAt, endAt, preview };
    }
    case "settleNow": {
      const { kind, marketId, winner, eventAt, preview } = action;
      return { kind, marketId, winner, eventAt, preview };
    }
    case "deleteMarket":
    case "clearCreatorBetLock":
    case "close": return { kind: action.kind, marketId: action.marketId, reason: action.reason };
    case "setMarketNote": return { kind: action.kind, marketId: action.marketId, text: action.text };
    case "createEvent":
    case "updateEvent": {
      const { kind, eventKind, name, description, startsAt, endsAt, scoreDays } = action;
      const fields = { eventKind, name, description, startsAt, endsAt, scoreDays };
      return kind === "createEvent" ? { kind, ...fields } : { kind, eventId: action.eventId, ...fields };
    }
    case "setMarketEvent": return { kind: action.kind, marketId: action.marketId, eventId: action.eventId };
    case "resolve": return { kind: action.kind, marketId: action.marketId, winner: action.winner };
    case "void": return { kind: action.kind, marketId: action.marketId };
    case "adjustBalance": return { kind: action.kind, playerId: action.playerId, delta: action.delta,
      expectedBalance: action.expectedBalance, reason: action.reason };
    case "undoBankruptcy":
    case "resetPlayer": return { kind: action.kind, playerId: action.playerId, reason: action.reason };
    case "setAdmin":
    case "setModerator": return { kind: action.kind, userId: action.userId, enabled: action.enabled, reason: action.reason };
    case "setFeatureFlag": return { kind: action.kind, flag: action.flag, value: action.value, reason: action.reason };
    case "editMarket": {
      const { kind, marketId, reason, question, criteria, closeAt, decideAt, excludedIds } = action;
      return { kind, marketId, reason, question, criteria, closeAt, decideAt, ...(excludedIds && { excludedIds }) };
    }
    case "reopenMarket": {
      const { kind, marketId, reason, expectedSettlement } = action;
      return { kind, marketId, reason, expectedSettlement };
    }
    case "exclude": return { kind: action.kind, marketId: action.marketId, excludedIds: action.excludedIds };
  }
}

function validPayload(value: Record<string, unknown>) {
  if (value.kind === "setResultDms") return typeof value.enabled === "boolean";
  if (value.kind === "setResultPush") {
    if (value.endpoint === null) return value.keys === null;
    return isResultPushEndpoint(value.endpoint) && (value.keys === null || isResultPushKeys(value.keys));
  }
  if (value.kind === "shopBuy") return isShopItemId(value.itemId) && isShopPrice(value.expectedPrice);
  if (value.kind === "equip") return isShopSlot(value.slot) && (value.itemId === null || isShopItemId(value.itemId));
  if (value.kind === "acknowledgeNotes") {
    return typeof value.noteId === "number" && Number.isSafeInteger(value.noteId) && value.noteId > 0;
  }
  if (value.kind === "setMarketNote") {
    return typeof value.marketId === "string" && uuid.test(value.marketId) && typeof value.text === "string";
  }
  if (value.kind === "createEvent" || value.kind === "updateEvent") {
    const { eventKind, name, description, startsAt, endsAt, eventId, scoreDays } = value;
    return (value.kind === "createEvent" || isMarketId(eventId)) && (eventKind === "event" || eventKind === "league")
      && typeof name === "string" && typeof description === "string"
      && Number.isSafeInteger(startsAt) && Number.isSafeInteger(endsAt)
      && (scoreDays === undefined || (eventKind === "league" && isScoreDays(scoreDays)));
  }
  if (value.kind === "setMarketEvent") {
    return isMarketId(value.marketId) && (value.eventId === null || isMarketId(value.eventId));
  }
  if (value.kind === "undoTrades") {
    return typeof value.marketId === "string" && uuid.test(value.marketId) &&
      isTradeWindow(value.startAt, value.endAt) && typeof value.preview === "string" && /^[a-f0-9]{64}$/.test(value.preview);
  }
  if (value.kind === "settleNow") {
    return isMarketId(value.marketId) && typeof value.winner === "string" && value.winner.length <= 40
      && isUtcDate(value.eventAt) && typeof value.preview === "string" && /^[a-f0-9]{64}$/.test(value.preview);
  }
  if (value.kind === "editMarket" || value.kind === "reopenMarket" || value.kind === "deleteMarket") {
    const { marketId, reason, question, criteria, closeAt, decideAt, excludedIds } = value;
    if (typeof marketId !== "string" || !uuid.test(marketId) || typeof reason !== "string" ||
        !reason.trim() || reason.trim().length > AUDIT_REASON_LIMIT) return false;
    if (value.kind === "deleteMarket") return true;
    if (value.kind === "reopenMarket") return isResolvedSettlement(value.expectedSettlement);
    return typeof question === "string" && typeof criteria === "string" &&
      (closeAt === null || Number.isSafeInteger(closeAt)) && (decideAt === null || Number.isSafeInteger(decideAt)) &&
      (!Object.hasOwn(value, "excludedIds") || isExcludedIds(excludedIds));
  }
  if (value.kind === "create") {
    const { question, criteria, closeAt, decideAt, marketKind, choices, excludedIds, condition, legs, eventId } = value;
    const strings = (list: unknown): list is string[] =>
      Array.isArray(list) && list.every(entry => typeof entry === "string");
    return typeof question === "string" && typeof criteria === "string" &&
      Number.isSafeInteger(closeAt) && Number.isSafeInteger(decideAt) &&
      (value.creatorWontBet === undefined || typeof value.creatorWontBet === "boolean") &&
      (!Object.hasOwn(value, "condition") || isMarketLink(condition)) &&
      (!Object.hasOwn(value, "legs") || (!Object.hasOwn(value, "condition") && isParlayLegs(legs))) &&
      (!Object.hasOwn(value, "eventId") || isMarketId(eventId)) &&
      (marketKind === "binary" || marketKind === "choice") && strings(choices) && strings(excludedIds);
  }
  if (value.kind === "clearCreatorBetLock" || value.kind === "close" || value.kind === "resolve" || value.kind === "void" || value.kind === "exclude") {
    if (typeof value.marketId !== "string" || !uuid.test(value.marketId)) return false;
    if (value.kind === "close" || value.kind === "clearCreatorBetLock") return typeof value.reason === "string";
    if (value.kind === "resolve") return typeof value.winner === "string";
    if (value.kind === "exclude") return isExcludedIds(value.excludedIds);
    return true;
  }
  if (value.kind === "adjustBalance" || value.kind === "undoBankruptcy" || value.kind === "resetPlayer" ||
      value.kind === "setAdmin" || value.kind === "setModerator" || value.kind === "setFeatureFlag") {
    const { reason } = value;
    if (typeof reason !== "string" || !reason.trim() || reason.length > AUDIT_REASON_LIMIT) return false;
    if (value.kind === "setFeatureFlag") return isFeatureFlagName(value.flag) && isFeatureFlagValue(value.value);
    if (value.kind === "setAdmin" || value.kind === "setModerator") {
      return isAdminId(value.userId) && value.userId.length <= 32 && typeof value.enabled === "boolean";
    }
    return isAdminId(value.playerId) && value.playerId.length <= 32 && (value.kind !== "adjustBalance" ||
      (Number.isSafeInteger(value.delta) && value.delta !== 0 && Number.isSafeInteger(value.expectedBalance)));
  }
  if (value.kind === "confirm") return typeof value.quoteId === "string" && uuid.test(value.quoteId);
  if (value.kind !== "quote") return true;
  const { marketId, trade, side, amount } = value;
  return typeof marketId === "string" && uuid.test(marketId) && (trade === "buy" || trade === "sell")
    && typeof side === "string" && side.length > 0 && side.length <= 40 && side === side.trim()
    && Number.isSafeInteger(amount) && (amount as number) > 0;
}

function parseAction(body: Buffer): Action | undefined {
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    if (typeof value !== "object" || value === null || Array.isArray(value)) return;
    const record = value as Record<string, unknown>;
    if (typeof record.kind !== "string" || !Object.hasOwn(payloadFields, record.kind)) return;
    const fields = ["kind", "actorId", "requestId", "at", ...payloadFields[record.kind as Action["kind"]]];
    if (record.kind === "create") {
      for (const optional of ["creatorWontBet", "condition", "legs", "eventId"]) {
        if (Object.hasOwn(record, optional)) fields.push(optional);
      }
    }
    if (record.kind === "editMarket" && Object.hasOwn(record, "excludedIds")) fields.push("excludedIds");
    if ((record.kind === "createEvent" || record.kind === "updateEvent") && Object.hasOwn(record, "scoreDays")) fields.push("scoreDays");
    if (Object.keys(record).length !== fields.length || !fields.every((field) => Object.hasOwn(record, field))) return;
    if (typeof record.actorId === "string" && /^[UW][A-Z0-9]{1,31}$/.test(record.actorId)
      && typeof record.requestId === "string" && uuid.test(record.requestId)
      && Number.isSafeInteger(record.at) && validPayload(record)) {
      return record as Action;
    }
  } catch {
    return;
  }
}

function siteTrade(action: Base & SiteTrade): SiteTrade {
  if (action.kind === "confirm") return { kind: "confirm", quoteId: action.quoteId };
  const { marketId, trade, side, amount } = action;
  return { kind: "quote", marketId, trade, side, amount };
}

/** Binds a stored website result to its actor and payload; `at` and requestId are left out so retries match. */
export function requestDigest(actorId: string, action: SiteTrade | Create | SiteManage | Bankrupt | ShopAction): string {
  return createHash("sha256").update(JSON.stringify([actorId, action])).digest("hex");
}

export async function startActionListener(config: Config, services: Services) {
  const key = Buffer.from(hkdfSync("sha256", config.secret, "", "monyo action channel v1", 32));
  const claims = new Map<string, number>();
  const actors = new Map<string, number>();
  let windowEnds = 0;
  let count = 0;
  let now = services.startedAt;

  async function handle(request: IncomingMessage, response: ServerResponse) {
    function send(status: number, result: Result) {
      response.writeHead(status, { "Content-Type": "application/json", Connection: "close" });
      response.end(JSON.stringify(result));
    }

    const refuse = (status: number, text: string) => send(status, { kind: "refused", text });
    const throttle = (retryMs: number) => {
      response.setHeader("Retry-After", Math.max(1, Math.ceil(retryMs / 1000)));
      refuse(429, "Try again shortly.");
    };

    if (request.method !== "POST" || request.url !== path) return refuse(404, "Action not found.");
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers["content-type"] ?? "")) {
      return refuse(415, "Send JSON.");
    }

    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      bytes += chunk.length;
      if (bytes > maxCreateBody) return refuse(413, "Request too large.");
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks);
    if (!signed(request, body, key)) {
      return bytes > maxBody ? refuse(413, "Request too large.") : refuse(401, "Invalid signature.");
    }
    const action = parseAction(body);
    if (!action) return refuse(bytes > maxBody ? 413 : 400, bytes > maxBody ? "Request too large." : "Invalid action.");
    const change = management(action);
    if (action.kind !== "create" && !change && bytes > maxBody) return refuse(413, "Request too large.");

    now = Math.max(now, services.now());
    const { actorId, requestId, at } = action;
    if (at < services.startedAt + futureSkew || at < now - maxAge || at > now + futureSkew) {
      return refuse(401, "Request outside time window.");
    }

    if (now >= windowEnds) {
      windowEnds = now + 1000;
      count = 0;
      actors.clear();
    }
    const actorCount = actors.get(actorId) ?? 0;
    if (count >= 60 || actorCount >= 8) return throttle(windowEnds - now);
    count++;
    actors.set(actorId, actorCount + 1);

    for (const [id, expiresAt] of claims) {
      if (expiresAt < now) claims.delete(id);
    }
    if (claims.has(requestId)) return refuse(409, "Request already used.");
    if (claims.size >= replayLimit) return throttle(maxAge + futureSkew);
    claims.set(requestId, at + maxAge);

    if (action.kind === "create" || action.kind === "bankrupt" || change) request.socket.setTimeout(19_000);
    try {
      const optingOut = (action.kind === "setResultDms" && !action.enabled) || (action.kind === "setResultPush" && !action.keys);
      if (!optingOut) {
        const member = await services.checkMember(actorId).catch(() => "unavailable");
        if (member === "unavailable") return refuse(503, "Membership unavailable.");
        if (member === "absent") return refuse(403, "Join #monyo-markets to play.");
      }
      if (action.kind === "balance") return send(200, { kind: "ok", ...services.readBalance(actorId) });
      if (action.kind === "acknowledgeNotes") {
        if (!services.acknowledgeNotes) return refuse(404, "Action not found.");
        services.acknowledgeNotes(actorId, action.noteId);
        return send(200, { kind: "notesAcknowledged" });
      }
      if (action.kind === "bankrupt") {
        if (!services.bankrupt) return refuse(404, "Action not found.");
        const outcome = await services.bankrupt(actorId, requestId, requestDigest(actorId, { kind: "bankrupt" }));
        if (typeof outcome === "string") return refuse(422, outcome);
        return "conflict" in outcome ? refuse(409, "Request already used.") : send(200, outcome);
      }
      if (action.kind === "shopBuy" || action.kind === "equip") {
        if (!services.shop) return refuse(404, "Action not found.");
        const { kind, itemId } = action;
        const shop = kind === "shopBuy" ? { kind, itemId, expectedPrice: action.expectedPrice }
          : { kind, itemId: action.itemId, slot: action.slot };
        const outcome = services.shop(actorId, requestId, requestDigest(actorId, shop), shop);
        if (typeof outcome === "string") return refuse(422, outcome);
        if ("conflict" in outcome) return refuse(409, "Request already used.");
        return send(outcome.kind === "priceChanged" ? 422 : 200, outcome);
      }
      if (action.kind === "create") {
        if (!services.create) return refuse(404, "Action not found.");
        const { question, criteria, closeAt, decideAt, marketKind, choices, excludedIds, creatorWontBet, condition, legs, eventId } = action;
        const creation = { kind: "create", question, criteria, closeAt, decideAt, marketKind, choices, excludedIds,
          ...(creatorWontBet && { creatorWontBet }),
          ...(condition && { condition: { marketId: condition.marketId, outcome: condition.outcome } }),
          ...(legs && { legs: legs.map(({ marketId, outcome }) => ({ marketId, outcome })) }),
          ...(eventId !== undefined && { eventId }),
        } as const;
        const outcome = await services.create(actorId, requestId, requestDigest(actorId, creation), creation);
        if (typeof outcome === "string") return refuse(422, outcome);
        return "conflict" in outcome ? refuse(409, "Request already used.") : send(200, outcome);
      }
      if (action.kind === "quote" || action.kind === "confirm") {
        const trade = siteTrade(action);
        const outcome = services.trade(actorId, requestId, requestDigest(actorId, trade), trade);
        if (outcome.status === 409) return refuse(409, "Request already used.");
        return send(outcome.status, outcome.body);
      }
      if (!change || !services.manage) return refuse(404, "Action not found.");
      const outcome = await services.manage(actorId, requestId, requestDigest(actorId, change), change);
      if (typeof outcome === "string") return refuse(422, outcome);
      return "conflict" in outcome ? refuse(409, "Request already used.") : send(200, outcome);
    } finally {
      // Stored action outcomes can be replayed once the request finishes.
      if (action.kind !== "balance") claims.delete(requestId);
    }
  }

  const server = createServer({
    requestTimeout: 3000, headersTimeout: 2000, connectionsCheckingInterval: 500,
  }, (request, response) => {
    void handle(request, response).catch((error: unknown) => {
      if (response.destroyed || response.headersSent) return;
      response.writeHead(500, { "Content-Type": "application/json", Connection: "close" });
      response.end(JSON.stringify({ kind: error instanceof UnconfirmedSaveError ? "outcome-unknown" : "failed" }));
    });
  });
  server.maxConnections = 64;
  server.setTimeout(3000, (socket) => socket.destroy());
  const listening = once(server, "listening");
  server.listen(config.port, config.host);
  await listening;
  server.on("error", (error) => console.error("Action listener error", error));
  return server;
}
