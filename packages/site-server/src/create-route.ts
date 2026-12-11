import { createHash, randomUUID } from "node:crypto";
import { isMarketId, isMarketLink, isParlayLegs, parlayCriteria } from "@monyo-markets/contract";
import type { MarketLink, State } from "@monyo-markets/contract";
import { actionCsrf, actionThrottle, signedAction } from "./actions.ts";
import { createActionForm } from "./balance-probe.ts";
import type { siteConfig } from "./config.ts";
import type { AuthResponse } from "./site-auth-routes.ts";
import { CREATE_COOKIE, CREATE_NOTICE_COOKIE } from "./site-auth.ts";
import { cookie, signedCookies } from "./site-cookies.ts";
import { marketPath } from "./trade-route.ts";

export const CREATE_PATH = "/create";
export const CREATE_SUBMIT_PATH = `${CREATE_PATH}/submit`;
const names = ["question", "criteria", "marketKind", "choices", "close", "decide"] as const;
const conditionNames = ["conditionMarketId", "conditionOutcome", "conditionPair"] as const;
type Values = Record<typeof names[number], string> & {
  excludedIds: string[]; creatorWontBet?: boolean; conditionMarketId?: string; conditionOutcome?: string;
  legs?: readonly MarketLink[]; eventId?: string;
};
export type CreateDraft = { values: Values; notice: string; request?: string; generatedQuestion?: boolean };
const draftSeconds = 300;
const draftLimit = 128;
const noticeSeconds = 30;
const empty = (status: number, headers: AuthResponse["headers"] = {}): AuthResponse => ({ status, headers, body: "" });
const eastern = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});

export function easternDateTime(instant: number) {
  return eastern.format(instant).replace(" ", "T");
}

export function easternInstant(value: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return;
  const wall = Date.parse(`${value}Z`);
  if (!Number.isFinite(wall)) return;
  return [4, 5].map(hours => wall + hours * 3_600_000)
    .find(instant => easternDateTime(instant) === value);
}

export function createAnnouncementNotice(secret: string, now: () => number, value: string | undefined, session: string, marketId: string) {
  const receipt = signedCookies(secret, now).verify(CREATE_NOTICE_COOKIE, value, noticeSeconds);
  if (receipt?.owner === actionCsrf(secret).token(session) && receipt.marketId === marketId) {
    return "Market created. Slack post failed.";
  }
}

type Config = Pick<ReturnType<typeof siteConfig>, "action" | "origin" | "secret">;
type Snapshot = (force: boolean) => { value: State; fallback: boolean };
type FormRequest = Parameters<ReturnType<typeof createActionForm>["read"]>[0] & { method: string };

export function createMarketRoute(config: Config, readState: Snapshot, now: () => number, fetchAction = fetch) {
  const post = config.action && signedAction(config.action, now, fetchAction);
  const form = createActionForm(config, 24_576);
  const csrf = actionCsrf(config.secret);
  const throttle = actionThrottle(now);
  const drafts = new Map<string, { owner: string; draft: CreateDraft; expiresAt: number }>();
  const owner = (session: string) => csrf.token(session);
  function requestToken(session: string, id: string = randomUUID(), digest = "") {
    const payload = `${id}.${digest}`;
    return `${payload}.${csrf.token(`create:${session}:${payload}`)}`;
  }

  function editedRequestId(session: string, original: string, digest: string) {
    const bytes = Buffer.from(csrf.token(`create-edit:${session}:${original}:${digest}`), "hex").subarray(0, 16);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = bytes.toString("hex");
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  }

  function readDraft(session: string, id?: string) {
    const entry = id && drafts.get(id);
    return entry && entry.owner === owner(session) && entry.expiresAt > now() ? entry.draft : undefined;
  }

  async function submit(request: FormRequest, session: string, actorId: string): Promise<AuthResponse> {
    if (!post) return empty(404);
    if (request.method !== "POST") return empty(405, { Allow: "POST" });
    const fields = await form.read(request, session);
    if (!(fields instanceof Map)) return fields;
    const token = fields.get("request") ?? "";
    const [id, previousDigest, signature, extra] = token.split(".");
    if (extra !== undefined || !isMarketId(id) || !csrf.valid(`create:${session}:${id}.${previousDigest}`, signature)) return empty(403);
    const excludedIds: string[] = [];
    for (const [name, value] of fields) {
      if (name === "csrf" || name === "request" || name === "legs" || name === "eventId" ||
          names.some(field => field === name) || conditionNames.some(field => field === name)) continue;
      if ((name === "creatorWontBet" || name === "generatedQuestion") && value === "on") continue;
      if (!/^exclude-[UW][A-Z0-9]{1,31}$/.test(name) || value !== "on") return empty(400);
      excludedIds.push(name.slice("exclude-".length));
    }
    if (!names.every(name => fields.has(name))) return empty(400);
    const eventId = fields.get("eventId");
    if (eventId && !isMarketId(eventId)) return empty(400);
    const pair = fields.get("conditionPair");
    if (pair !== undefined && (fields.has("conditionMarketId") || fields.has("conditionOutcome"))) return empty(400);
    const separator = pair?.indexOf(":") ?? -1;
    if (pair && pair !== "none" && separator < 0) return empty(400);
    const conditionMarketId = separator >= 0 ? pair?.slice(0, separator) : fields.get("conditionMarketId");
    const conditionOutcome = separator >= 0 ? pair?.slice(separator + 1) : fields.get("conditionOutcome");
    let legs: readonly MarketLink[] | undefined;
    if (fields.has("legs")) {
      if (conditionMarketId !== undefined || conditionOutcome !== undefined || fields.get("marketKind") !== "binary") return empty(400);
      try {
        const parsed: unknown = JSON.parse(fields.get("legs")!);
        if (!isParlayLegs(parsed)) return empty(400);
        legs = parsed.map(({ marketId, outcome }) => ({ marketId, outcome }));
      } catch {
        return empty(400);
      }
    }
    const values = { ...Object.fromEntries(names.map(name => [name, fields.get(name)])), excludedIds: excludedIds.sort(),
      ...(legs && { legs, criteria: parlayCriteria() }),
      ...(eventId && { eventId }),
      ...(fields.has("creatorWontBet") && { creatorWontBet: true }),
      ...(conditionMarketId && { conditionMarketId }), ...(conditionOutcome && { conditionOutcome }),
    } as Values;
    const digest = createHash("sha256").update(JSON.stringify(values)).digest("hex");
    const originalDigest = previousDigest || digest;
    const requestId = digest === originalDigest ? id : editedRequestId(session, id, digest);
    const retry = requestToken(session, id, originalDigest);
    const generatedQuestion = legs && fields.has("generatedQuestion");

    function restore(notice: string, request?: string) {
      for (const [id, entry] of drafts) if (entry.expiresAt <= now()) drafts.delete(id);
      if (drafts.size >= draftLimit) drafts.delete(drafts.keys().next().value!);
      const id = randomUUID();
      drafts.set(id, { owner: owner(session), draft: { notice, values, request, generatedQuestion }, expiresAt: now() + draftSeconds * 1000 });
      return empty(303, { Location: CREATE_PATH, "Set-Cookie": cookie(CREATE_COOKIE, id, draftSeconds, CREATE_PATH) });
    }

    const { question, criteria, marketKind } = values;
    if (marketKind !== "binary" && marketKind !== "choice") return empty(400);
    const condition = conditionMarketId || conditionOutcome ? { marketId: conditionMarketId, outcome: conditionOutcome } : undefined;
    if (condition && !isMarketLink(condition)) return restore("Choose a condition market and outcome.", retry);
    const closeAt = easternInstant(values.close);
    const decideAt = easternInstant(values.decide);
    if (closeAt === undefined) return restore("Enter a valid Eastern closing time.");
    if (decideAt === undefined) return restore("Decided by must be a valid date and time.");
    if (throttle(actorId)) return restore("Too many attempts. Try again in a minute.", retry);
    const choices = marketKind === "choice" ? values.choices.trim().split(/\r?\n/).map(choice => choice.trim()) : [];
    try {
      const response = await post({
        kind: "create", actorId, requestId, question, criteria, marketKind, choices, closeAt, decideAt, excludedIds,
        ...(values.creatorWontBet && { creatorWontBet: true }), ...(condition && { condition }), ...(legs && { legs }),
        ...(eventId && { eventId }),
      }, AbortSignal.timeout(20_000));
      const result = await response.json();
      if (response.ok && result?.kind === "created" && typeof result.marketId === "string" && isMarketId(result.marketId) &&
          Number.isSafeInteger(result.revision) && result.revision >= 0 && typeof result.announcementFailed === "boolean") {
        readState(true);
        const location = marketPath(result.marketId);
        const cookies = [cookie(CREATE_COOKIE, "", 0, CREATE_PATH)];
        if (result.announcementFailed) {
          cookies.push(signedCookies(config.secret, now).sign(CREATE_NOTICE_COOKIE,
            { owner: owner(session), marketId: result.marketId }, noticeSeconds, location));
        }
        return empty(303, { Location: location, "Set-Cookie": cookies });
      }
      if (!response.ok && result?.kind === "refused" && typeof result.text === "string" && result.text.length <= 256) {
        return restore(result.text, retry);
      }
    } catch (error) {
      console.error("Market create outcome unavailable", error instanceof Error ? error.name : "Unknown error");
    }
    return restore("Check Markets before retrying.", retry);
  }

  return { submit, requestToken, readDraft };
}
