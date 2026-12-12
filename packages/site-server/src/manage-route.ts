import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { AUDIT_REASON_LIMIT, canUseCreatorFallback, creatorHasSettlementConflict, deleteMarketParlayRefusal, flaggedTradeWindow, isResolvedSettlement, isExcludedIds, isMarketId, isTradeWindow, isUnsettled, marketResolutionRefusal, planSettleNow, planTradeUndo, status } from "@monyo-markets/contract";
import type { Market, SettleNow, State, TradeWindow } from "@monyo-markets/contract";
import { actionThrottle, redirectAfterActionWrite, signedAction } from "./actions.ts";
import { hasAdminAccess, hasStaffAccess } from "./admin-console.ts";
import { easternInstant } from "./create-route.ts";
import { createActionForm } from "./balance-probe.ts";
import type { siteConfig } from "./config.ts";
import { adminRefusal } from "./site-auth-routes.ts";
import type { AuthResponse } from "./site-auth-routes.ts";
import { MANAGE_COOKIE } from "./site-auth.ts";
import { signedCookies } from "./site-cookies.ts";
import { marketPath } from "./trade-route.ts";

const receiptSeconds = 300;
const reply = (status: number, headers: AuthResponse["headers"] = {}): AuthResponse => ({ status, headers, body: "" });

type Config = Pick<ReturnType<typeof siteConfig>, "action" | "origin" | "secret">;
type FormRequest = Parameters<ReturnType<typeof createActionForm>["read"]>[0] & { method: string };
type Viewer = { session: string; userId: string; marketId: string };
type Decision = { kind: "resolve"; winner: string } | { kind: "void" } | { kind: "deleteMarket"; reason: string };
type AdminChange =
  | { kind: "editMarket"; reason: string; question: string; criteria: string; excludedIds?: string[];
      closeAt: number | null; decideAt: number | null }
  | { kind: "reopenMarket"; reason: string; expectedSettlement: Extract<Market["settlement"], { status: "resolved" }> };
type Change = Decision | { kind: "exclude"; excludedIds: string[] } | { kind: "close" | "clearCreatorBetLock"; reason: string }
  | { kind: "setMarketNote"; text: string };

function undoWindow(fields: Map<string, string>, state: State, marketId: string): TradeWindow | undefined {
  const flagId = fields.get("flag");
  if (flagId !== undefined) {
    const flag = state.flags?.find(entry => entry.id === flagId && entry.marketId === marketId && !entry.undoId);
    if (flag) return flaggedTradeWindow(flag, state.trades);
    return;
  }
  const start = easternInstant(fields.get("start") ?? "");
  const end = easternInstant(fields.get("end") ?? "");
  if (start !== undefined && end !== undefined && start <= end) {
    return { startAt: new Date(start).toISOString(), endAt: new Date(end + 59_999).toISOString() };
  }
}

export function marketControls(state: State, market: Market, userId: string, now: number) {
  const admin = !market.deletedAt && state.admins?.includes(userId) === true;
  const moderator = !market.deletedAt && state.moderators?.includes(userId) === true;
  const creator = !market.deletedAt && market.creatorId === userId;
  const phase = status(market, now);
  const conflicted = creator && creatorHasSettlementConflict(market, state.trades, Object.values(state.markets));
  const mustHandOff = conflicted && !canUseCreatorFallback(state, userId);
  return {
    resolve: !mustHandOff && (creator || admin || moderator) && !marketResolutionRefusal(market, phase, state.markets),
    void: phase !== "voided" && !mustHandOff && (admin || moderator),
    deleteMarket: admin,
    close: phase === "open" && !mustHandOff && (creator || admin || moderator),
    settleNow: phase === "open" && !mustHandOff && (admin || moderator) && !marketResolutionRefusal(market, "closed", state.markets),
    exclude: isUnsettled(market) && (creator || admin || moderator),
    setMarketNote: isUnsettled(market) && (creator || admin || moderator),
    editCloseTime: admin && !conflicted,
    reopen: admin && !market.legs && !conflicted && market.settlement?.status === "resolved",
    closeReason: (admin || moderator) && !creator,
    clearCreatorBetLock: market.creatorWontBet === true && (admin || moderator),
    undoTrades: isUnsettled(market) && (admin || moderator),
  };
}

function parseChange(fields: Map<string, string>): Change | undefined {
  const kind = fields.get("kind");
  const common = ["csrf", "kind", "request"];
  const keys = [...fields.keys()].filter(key => !common.includes(key));
  const winner = fields.get("winner");
  const note = fields.get("text");
  if (kind === "setMarketNote" && note !== undefined && keys.length === 1) {
    return { kind, text: note.trim() };
  }
  if (kind === "resolve" && winner && winner.length <= 40 && keys.every(key => key === "winner" || key === "confirmation")) {
    return { kind, winner };
  }
  if (kind === "void" && keys.every(key => key === "confirmation")) return { kind };
  if (kind === "deleteMarket" && keys.every(key => key === "reason" || key === "confirmation")) {
    const reason = fields.get("reason")?.trim();
    if (reason && reason.length <= AUDIT_REASON_LIMIT) return { kind, reason };
  }
  if ((kind === "close" || kind === "clearCreatorBetLock") && keys.every(key => key === "reason")) {
    return { kind, reason: fields.get("reason")?.trim() ?? "" };
  }
  if (kind === "exclude" && keys.every(key => key.startsWith("exclude-") && fields.get(key) === "on")) {
    const excludedIds = keys.map(key => key.slice(8)).sort();
    if (isExcludedIds(excludedIds)) return { kind, excludedIds };
  }
}

function parseAdminChange(kind: "editMarket" | "reopenMarket", fields: Map<string, string>): AdminChange | undefined {
  const reason = fields.get("reason")?.trim();
  if (!reason || reason.length > AUDIT_REASON_LIMIT) return;
  const common = ["csrf", "kind", "request", "reason"];
  if (kind === "reopenMarket") {
    if ([...fields.keys()].some(key => !common.includes(key) && key !== "expectedSettlement")) return;
    try {
      const expectedSettlement: unknown = JSON.parse(fields.get("expectedSettlement") ?? "");
      if (isResolvedSettlement(expectedSettlement)) return { kind, reason, expectedSettlement };
    } catch {
      return;
    }
    return;
  }
  const question = fields.get("question")?.trim();
  const criteria = fields.get("criteria")?.trim();
  if (!question || !criteria) return;
  const keys = [...fields.keys()].filter(key => ![...common, "question", "criteria", "close", "decide", "originalExcludedIds"].includes(key));
  if (keys.some(key => !key.startsWith("exclude-") || fields.get(key) !== "on")) return;
  const excludedIds = keys.map(key => key.slice(8)).sort();
  const close = fields.get("close");
  const decide = fields.get("decide");
  const closeAt = close ? easternInstant(close) : null;
  const decideAt = decide ? easternInstant(decide) : null;
  if (closeAt === undefined || decideAt === undefined || !isExcludedIds(excludedIds)) return;
  try {
    const original: unknown = JSON.parse(fields.get("originalExcludedIds") ?? "");
    if (!isExcludedIds(original)) return;
    const changed = !isDeepStrictEqual(excludedIds, [...new Set(original)].sort());
    return { kind, reason, question, criteria, closeAt, decideAt, ...(changed && { excludedIds }) };
  } catch {
    return;
  }
}

export function createManageRoute(config: Config, read: (force?: boolean) => { value: State; fallback: boolean },
  now: () => number, fetchAction = fetch) {
  const post = config.action && signedAction(config.action, now, fetchAction);
  const form = createActionForm(config, 24_576);
  const receipts = signedCookies(config.secret, now);
  const throttle = actionThrottle(now);

  function receipt(viewer: Viewer, value: string | undefined) {
    const data = receipts.verify(MANAGE_COOKIE, value, receiptSeconds);
    if (data?.owner === form.token(viewer.session) && data.marketId === viewer.marketId && data.userId === viewer.userId) return data;
  }

  function panel(viewer: Viewer, value: string | undefined) {
    const data = receipt(viewer, value);
    if (typeof data?.notice === "string") return { notice: data.notice };
    if (!data || typeof data.requestId !== "string" || !isMarketId(data.requestId) || !value) return;
    if (data.kind === "resolve" && typeof data.winner === "string") {
      return { decision: { kind: data.kind, winner: data.winner } as const, requestId: data.requestId, proof: value };
    }
    if (data.kind === "undoTrades" && typeof data.startAt === "string" && typeof data.endAt === "string" && typeof data.preview === "string") {
      return { undo: { startAt: data.startAt, endAt: data.endAt, preview: data.preview }, requestId: data.requestId, proof: value, fromFlag: data.fromFlag === true };
    }
    if (data.kind === "settleNow" && typeof data.winner === "string" && typeof data.eventAt === "string" && typeof data.preview === "string") {
      return { settle: { winner: data.winner, eventAt: data.eventAt, preview: data.preview }, requestId: data.requestId, proof: value };
    }
    if (data.kind === "void") return { decision: { kind: data.kind } as const, requestId: data.requestId, proof: value };
    if (data.kind === "deleteMarket" && typeof data.reason === "string") {
      return { decision: { kind: data.kind, reason: data.reason } as const, requestId: data.requestId, proof: value };
    }
  }

  async function submit(request: FormRequest, viewer: Viewer): Promise<AuthResponse> {
    if (!post) return reply(404);
    if (request.method !== "POST") return reply(405, { Allow: "POST" });
    const fields = await form.read(request, viewer.session);
    if (!(fields instanceof Map)) return fields;
    if (fields.get("kind") === "cancel" && fields.size === 2) {
      const location = marketPath(viewer.marketId);
      return reply(303, { Location: location, "Set-Cookie": receipts.clear(MANAGE_COOKIE, location) });
    }
    const kind = fields.get("kind");
    const admin = kind === "editMarket" || kind === "reopenMarket";
    const adminSnapshot = admin || kind === "deleteMarket" ? read(true) : undefined;
    if (adminSnapshot?.fallback) return reply(503);
    if (adminSnapshot && !hasAdminAccess(adminSnapshot.value, viewer.userId)) return adminRefusal();

    const requestId = fields.get("request");
    if (!requestId || !isMarketId(requestId)) return reply(400);
    const { marketId, userId, session } = viewer;
    const market = marketPath(marketId);
    const flag = kind === "undoTrades" && fields.has("flag") && !fields.has("confirmation");
    let location = admin ? "/admin?tab=markets" : flag ? "/admin?tab=economy" : market;
    let cookiePath = admin || flag ? "/admin" : market;
    const sign = (data: object) => receipts.sign(MANAGE_COOKIE,
      { ...data, owner: form.token(session), userId, marketId }, receiptSeconds, cookiePath);
    let clearPreview = false;
    const cookies = (value: string) => clearPreview ? [value, receipts.clear(MANAGE_COOKIE, market)] : value;
    const redirect = (data: object) => reply(303, { Location: location, "Set-Cookie": cookies(sign(data)) });
    let undo;
    if (kind === "undoTrades") {
      const snapshot = read(true);
      if (snapshot.fallback) return reply(503);
      if (!hasStaffAccess(snapshot.value, userId)) return adminRefusal();
      const proof = fields.get("confirmation");
      if (proof === undefined) {
        const window = undoWindow(fields, snapshot.value, marketId);
        if (!window) return redirect({ notice: "Enter a valid trade window." });
        try {
          const { preview } = planTradeUndo(snapshot.value, marketId, window);
          location = market;
          cookiePath = market;
          return redirect({ ...window, kind, requestId, preview, fromFlag: flag });
        } catch (error) {
          return redirect({ notice: error instanceof Error ? error.message : "Could not review trades." });
        }
      }
      const pending = panel(viewer, proof);
      if (!pending?.undo || pending.requestId !== requestId || !isTradeWindow(pending.undo.startAt, pending.undo.endAt)) return reply(403);
      if (pending.fromFlag) {
        clearPreview = true;
        location = "/admin?tab=economy";
        cookiePath = "/admin";
      }
      undo = { kind, ...pending.undo } as const;
    }
    let settle: SettleNow | undefined;
    if (kind === "settleNow") {
      const snapshot = read(true);
      if (snapshot.fallback) return reply(503);
      if (!hasStaffAccess(snapshot.value, userId)) return adminRefusal();
      const proof = fields.get("confirmation");
      if (proof === undefined) {
        const target = Object.hasOwn(snapshot.value.markets, marketId) && snapshot.value.markets[marketId];
        const winner = fields.get("winner");
        const eventTime = easternInstant(fields.get("eventAt") ?? "");
        if (fields.size !== 5 || !winner || winner.length > 40) return reply(400);
        if (eventTime === undefined) return redirect({ notice: "Enter a valid event time." });
        const eventAt = new Date(eventTime).toISOString();
        const reviewedAt = now();
        if (!target || !marketControls(snapshot.value, target, userId, reviewedAt).settleNow) {
          return redirect({ notice: "This market cannot be settled now." });
        }
        try {
          const { preview } = planSettleNow(snapshot.value, marketId, winner, eventAt, reviewedAt);
          return redirect({ kind, requestId, winner, eventAt, preview });
        } catch (error) {
          return redirect({ notice: error instanceof Error ? error.message : "Could not review settlement." });
        }
      }
      const pending = panel(viewer, proof);
      if (fields.size !== 4 || !pending?.settle || pending.requestId !== requestId) return reply(403);
      settle = { kind, marketId, ...pending.settle };
    }
    const change = undo ?? settle ?? (admin ? parseAdminChange(kind, fields) : parseChange(fields));
    if (!change) return reply(400);
    if (change.kind === "resolve" || change.kind === "void" || change.kind === "deleteMarket") {
      const proof = fields.get("confirmation");
      if (proof === undefined) {
        if (change.kind === "deleteMarket" && adminSnapshot) {
          const notice = deleteMarketParlayRefusal(adminSnapshot.value.markets, marketId);
          if (notice) return redirect({ notice });
        }
        return redirect({ ...change, requestId });
      }
      const pending = receipt(viewer, proof);
      if (pending?.requestId !== requestId || pending.kind !== change.kind ||
        (change.kind === "resolve" && pending.winner !== change.winner) ||
        (change.kind === "deleteMarket" && pending.reason !== change.reason)) return reply(403);
    }
    const retryAfter = throttle(userId);
    if (retryAfter) return redirect({ notice: "Too many attempts. Try again shortly." });

    try {
      const response = await post({ ...change, marketId, actorId: userId, requestId }, AbortSignal.timeout(16_000));
      const result = await response.json();
      if (!response.ok && result?.kind === "refused" && typeof result.text === "string" && result.text.length <= 256) {
        return redirect({ notice: result.text });
      }
      if (response.ok && result?.kind === "updated" && typeof result.announcementFailed === "boolean" &&
        Number.isSafeInteger(result.revision) && result.revision >= 0) {
        if (result.announcementFailed) return redirect({
          notice: change.kind === "deleteMarket" ? "Market deleted. Slack update failed." : "Market updated. Slack update failed.",
        });
        const redirected: AuthResponse = await redirectAfterActionWrite(result.revision, read, notice => sign({ notice }), { location });
        const header = redirected.headers["Set-Cookie"];
        const value = typeof header === "string" ? header : undo ? sign({ notice: "Trades undone." }) : admin
          ? sign({ notice: kind === "reopenMarket" ? "Market reopened." : "Market updated." })
          : receipts.clear(MANAGE_COOKIE, cookiePath);
        redirected.headers["Set-Cookie"] = cookies(value);
        return redirected;
      }
    } catch {
      return redirect({ notice: "Market update unconfirmed." });
    }
    return redirect({ notice: "Market update unconfirmed." });
  }

  function adminNotice(session: string, value?: string) {
    const data = receipts.verify(MANAGE_COOKIE, value, receiptSeconds);
    if (data?.owner === form.token(session) && typeof data.notice === "string") return data.notice;
  }

  return { submit, panel, adminNotice, csrf: form.token, requestId: randomUUID };
}
