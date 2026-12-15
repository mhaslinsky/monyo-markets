import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { eventEditPath, eventPath, getEntry, isMarketId, isScoreDays, LEAGUE_MARKET_REFUSAL, NEW_EVENT_PATH } from "@monyo-markets/contract";
import type { EventRecord, State } from "@monyo-markets/contract";
import { actionThrottle, redirectAfterActionWrite, signedAction } from "./actions.ts";
import { hasStaffAccess } from "./admin-console.ts";
import { createActionForm } from "./balance-probe.ts";
import type { siteConfig } from "./config.ts";
import { easternDateTime, easternInstant } from "./create-route.ts";
import { adminRefusal } from "./site-auth-routes.ts";
import type { AuthResponse } from "./site-auth-routes.ts";
import { MANAGE_COOKIE } from "./site-auth.ts";
import { signedCookies } from "./site-cookies.ts";

export const EVENT_ADMIN_SUBMIT_PATH = "/admin/events/submit";
export const PLAYER_EVENT_SUBMIT_PATH = "/events/submit";
const eventsTab = "/admin?tab=events";
const maxRateLimitRetries = 3;
const maxRetrySeconds = 2;
const noticeSeconds = 300;
const newTarget = "new";
const editorPath = (eventId: string) => `${eventsTab}&edit=${eventId}#event-editor`;
const detailsFields = new Set(["csrf", "request", "eventId", "updatedAt", "kind", "name", "description", "startsAt", "endsAt", "scoreDays"]);
const reply = (status: number, headers: AuthResponse["headers"] = {}): AuthResponse => ({ status, headers, body: "" });

type Config = Pick<ReturnType<typeof siteConfig>, "action" | "origin" | "secret">;
type FormRequest = Parameters<ReturnType<typeof createActionForm>["read"]>[0] & { method: string };
type Viewer = { session: string; userId: string };
type WriteTiming = Pick<NonNullable<Parameters<typeof redirectAfterActionWrite>[3]>, "now" | "wait">;
type Move = { marketId: string; eventId: string | null; previous: string | null };
type Mode = {
  cookiePath: (target: string) => string;
  form: (eventKind: string, event?: EventRecord) => string;
  saved: (eventId: string) => string;
};

const staffMode: Mode = {
  cookiePath: () => "/admin",
  form: (eventKind, event) => event ? editorPath(event.id) : `${eventsTab}&new=${eventKind}#event-editor`,
  saved: editorPath,
};

const playerMode: Mode = {
  cookiePath: target => target === newTarget ? NEW_EVENT_PATH : eventPath(target),
  form: (_eventKind, event) => event ? eventEditPath(event.id) : NEW_EVENT_PATH,
  saved: eventPath,
};

function eventTime(value: string, saved?: string) {
  const instant = saved === undefined ? undefined : Date.parse(saved);
  return instant !== undefined && easternDateTime(instant) === value ? instant : easternInstant(value);
}

function marketMoves(fields: Map<string, string>, state: State, event?: EventRecord) {
  const original = new Set<string>();
  const checked = new Map<string, string | null>();
  for (const [field, value] of fields) {
    if (detailsFields.has(field)) continue;
    if (!event) return;
    const marketId = field.slice(7);
    const market = isMarketId(marketId) ? getEntry(state.markets, marketId) : undefined;
    if (!market || market.deletedAt) return;
    if (field.startsWith("member-") && value === "on") original.add(marketId);
    else if (field.startsWith("market-") && (value === "none" || isMarketId(value))) {
      checked.set(marketId, value === "none" ? null : value);
    } else return;
  }
  if (!event) return [];
  const moves: Move[] = [];
  for (const marketId of original) {
    if (!checked.has(marketId)) moves.push({ marketId, eventId: null, previous: event.id });
  }
  for (const [marketId, previous] of checked) {
    if (!original.has(marketId) && previous !== event.id) moves.push({ marketId, eventId: event.id, previous });
  }
  return moves;
}

export function createEventAdminRoute(config: Config, read: (force?: boolean) => { value: State; fallback: boolean },
  now: () => number, fetchAction = fetch) {
  return eventRoute(config, read, now, fetchAction, staffMode);
}

export function createPlayerEventRoute(config: Config, read: (force?: boolean) => { value: State; fallback: boolean },
  now: () => number, fetchAction = fetch, timing: WriteTiming = {}) {
  return eventRoute(config, read, now, fetchAction, playerMode, timing);
}

function eventRoute(config: Config, read: (force?: boolean) => { value: State; fallback: boolean },
  now: () => number, fetchAction: typeof fetch, mode: Mode, timing: WriteTiming = {}) {
  const player = mode === playerMode;
  const post = config.action && signedAction(config.action, now, fetchAction);
  const form = createActionForm(config, 65_536);
  const receipts = signedCookies(config.secret, now);
  const throttle = actionThrottle(now);

  async function submit(request: FormRequest, viewer: Viewer | null): Promise<AuthResponse> {
    if (!viewer) return reply(401);
    if (request.method !== "POST") return reply(405, { Allow: "POST" });
    if (!post) return reply(404);
    const fields = await form.read(request, viewer.session);
    if (!(fields instanceof Map)) return fields;
    const snapshot = read(true);
    if (snapshot.fallback) return reply(503);
    if (!player && !hasStaffAccess(snapshot.value, viewer.userId)) return adminRefusal();

    const eventId = fields.get("eventId");
    const current = eventId && getEntry(snapshot.value.events ?? {}, eventId);
    if (eventId !== undefined && (!isMarketId(eventId) || !current)) return reply(404);
    const event = current || undefined;
    // Players get plain events only. The engine enforces this too; checking here refuses before any signed call.
    if (player && event && (event.kind !== "event" || event.createdBy !== viewer.userId)) return reply(404);
    const requestId = fields.get("request");
    const eventKind = fields.get("kind");
    const name = fields.get("name")?.trim();
    const description = fields.get("description")?.split(/[\r\n\u2028\u2029]+/).map(line => line.trim()).filter(Boolean).join(" ");
    const start = fields.get("startsAt");
    const end = fields.get("endsAt");
    const originalUpdatedAt = fields.get("updatedAt");
    if (!isMarketId(requestId) || (eventKind !== "event" && (player || eventKind !== "league")) ||
        name === undefined || description === undefined || start === undefined || end === undefined ||
        Boolean(event) !== Boolean(originalUpdatedAt)) return reply(400);
    const moves = marketMoves(fields, snapshot.value, event);
    if (!moves || (player && moves.length)) return reply(400);

    let location = mode.form(eventKind, event);
    let target = event?.id ?? newTarget;
    const flash = (notice: string) => receipts.sign(MANAGE_COOKIE, {
      notice, owner: form.token(viewer.session), ...(player && { target }),
    }, noticeSeconds, mode.cookiePath(target));
    const redirect = (notice: string) => reply(303, { Location: location, "Set-Cookie": flash(notice) });
    if ((eventKind === "league" || event?.kind === "league") && moves.length) return redirect(LEAGUE_MARKET_REFUSAL);
    const scoreInput = eventKind === "league" ? fields.get("scoreDays") : undefined;
    const scoreDays = scoreInput ? Number(scoreInput) : undefined;
    if (scoreDays !== undefined && !isScoreDays(scoreDays)) return redirect("Enter 14 to 28 scoring days.");
    const startsAt = eventTime(start, event?.startsAt);
    const endsAt = eventTime(end, event?.endsAt);
    if (startsAt === undefined || endsAt === undefined) return redirect("Enter valid Eastern dates.");
    if (startsAt >= endsAt) return redirect("End must be after start.");
    const changed = !event || event.kind !== eventKind || event.name !== name || event.description !== description ||
      Date.parse(event.startsAt) !== startsAt || Date.parse(event.endsAt) !== endsAt ||
      (scoreDays !== undefined && scoreDays !== event.scoreDays);
    if (changed && event && event.updatedAt !== originalUpdatedAt) return redirect("This event changed. Review it before saving.");

    const pending = moves.filter(move => (getEntry(snapshot.value.markets, move.marketId)?.eventId ?? null) !== move.eventId);
    if (pending.some(move => (getEntry(snapshot.value.markets, move.marketId)?.eventId ?? null) !== move.previous)) {
      return redirect("A market moved. Review the list before saving.");
    }
    if (throttle(viewer.userId)) return redirect("Try again shortly.");

    let revision: number | undefined;
    let movesSaved = 0;
    const finish = async (notice?: string) => {
      if (revision === undefined) return redirect(notice ?? "No changes to save.");
      const result = await redirectAfterActionWrite(revision, read,
        waiting => flash(notice ? `${notice} ${waiting}.` : waiting), { ...timing, location });
      const saved = notice ?? (eventKind === "league" ? "League saved." : "Event saved.");
      if (!player || event) {
        result.headers["Set-Cookie"] ??= flash(saved);
        return result;
      }
      // A lagging snapshot doesn't have the new event, so its page would 404; show the notice on the form.
      if (result.headers["Set-Cookie"]) {
        target = newTarget;
        return reply(303, { Location: NEW_EVENT_PATH, "Set-Cookie": flash(`${saved} Catching up.`) });
      }
      return reply(303, { ...result.headers, "Set-Cookie": [flash(saved), receipts.clear(MANAGE_COOKIE, NEW_EVENT_PATH)] });
    };
    const moveNotice = (notice: string) =>
      `${movesSaved} market ${movesSaved === 1 ? "move" : "moves"} saved. ${notice}`;
    const send = async (action: object, actionRequestId: string, create = false) => {
      const payload = { ...action, actorId: viewer.userId, requestId: actionRequestId };
      const attempt = () => post(payload, AbortSignal.timeout(16_000));
      let response = await attempt();
      for (let retries = 0; response.status === 429 && retries < maxRateLimitRetries; retries++) {
        const retryAfter = response.headers.get("Retry-After") ?? "";
        const seconds = /^\d+$/.test(retryAfter) ? Math.min(maxRetrySeconds, Number(retryAfter)) : 1;
        await response.body?.cancel();
        if (seconds > 0) await delay(seconds * 1000);
        response = await attempt();
      }
      const result = await response.json();
      if (!response.ok && result?.kind === "refused" && typeof result.text === "string" && result.text.length <= 256) {
        return result.text;
      }
      if (!response.ok || !Number.isSafeInteger(result?.revision) || result.revision < 0) throw new Error();
      if (create) {
        if (result.kind !== "eventCreated" || !isMarketId(result.eventId)) throw new Error();
        location = mode.saved(result.eventId);
        target = result.eventId;
      } else if (result.kind !== "updated" || result.announcementFailed !== false) throw new Error();
      else if (event) location = mode.saved(event.id);
      revision = result.revision;
    };

    try {
      if (changed) {
        const action = event ? { kind: "updateEvent", eventId: event.id } : { kind: "createEvent" };
        const refusal = await send({ ...action, eventKind, name, description, startsAt, endsAt, scoreDays }, requestId, !event);
        if (refusal !== undefined) return redirect(refusal);
      }
      for (const { marketId, eventId } of pending) {
        const refusal = await send({ kind: "setMarketEvent", marketId, eventId }, randomUUID());
        if (refusal !== undefined) return finish(moveNotice(refusal));
        movesSaved++;
      }
    } catch {
      const notice = "Save unconfirmed. Review before retrying.";
      return finish(movesSaved > 0 ? moveNotice(notice) : notice);
    }
    return finish();
  }

  /** A player notice shows only on its own event, or on the new-event form when target is omitted. */
  function notice(session: string, value: string | undefined, target = newTarget) {
    const data = receipts.verify(MANAGE_COOKIE, value, noticeSeconds);
    if (data?.owner === form.token(session) && data.target === target && typeof data.notice === "string") return data.notice;
  }

  return { submit, notice, csrf: form.token, requestId: randomUUID };
}
