import { createHmac, hkdfSync, randomUUID, timingSafeEqual } from "node:crypto";
import type { Quote, State } from "@monyo-markets/contract";
import { actionThrottle, redirectAfterActionWrite } from "./actions.ts";
import { createActionForm } from "./balance-probe.ts";
import type { siteConfig } from "./config.ts";
import type { AuthResponse } from "./site-auth-routes.ts";
import { TRADE_COOKIE } from "./site-auth.ts";
import { signedCookies } from "./site-cookies.ts";
import { isQuoteFor, tradeClient } from "./trade-client.ts";
import type { TradeOrder, TradeResult } from "./trade-client.ts";

// A pending quote outlives its 60-second expiry so a late Confirm still gets the engine's refreshed quote.
const QUOTE_SECONDS = 300;
const NOTICE_SECONDS = 20;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const quoteFields = ["csrf", "request", "trade", "side", "amount"];
const confirmFields = ["csrf", "request"];

export const marketPath = (marketId: string) => `/markets/${marketId}`;
export const tradePath = (marketId: string) => `${marketPath(marketId)}/trade`;

export type TradePanelState =
  | { kind: "quote"; quote: Quote; refreshed?: boolean; notice?: string }
  | { kind: "filled"; quote: Quote; balance: number; catchingUp?: boolean }
  | { kind: "notice"; text: string };

function isPanelState(value: unknown, userId: string, marketId: string, age: number): value is TradePanelState {
  const state = value as Partial<Record<string, unknown>> | null;
  if (state?.kind === "notice") return typeof state.text === "string" && age < NOTICE_SECONDS * 1000;
  const quote = state?.quote;
  if (!isQuoteFor(quote, userId) || quote.marketId !== marketId) return false;
  return state?.kind === "quote" || (state?.kind === "filled" && Number.isSafeInteger(state.balance) && age < NOTICE_SECONDS * 1000);
}

/** Request tokens carry a form-render requestId, MAC-bound to the session, the market's trade route and the quote it confirms. */
export function tradeForms(secret: string, now: () => number, scope = "trade") {
  const key = Buffer.from(hkdfSync("sha256", secret, "", "monyo trade request v1", 32));
  const cookies = signedCookies(secret, now);
  const mac = (session: string, marketId: string, parts: string[]) =>
    createHmac("sha256", key).update([scope, session, tradePath(marketId), ...parts].join("\n")).digest("hex");

  return {
    token(session: string, marketId: string, quoteId?: string) {
      const parts = quoteId === undefined ? [randomUUID()] : [randomUUID(), quoteId];
      return [...parts, mac(session, marketId, parts)].join(".");
    },
    read(session: string, marketId: string, value: string | undefined) {
      const parts = value?.split(".") ?? [];
      const supplied = parts.pop() ?? "";
      const [requestId, quoteId] = parts;
      if (parts.length < 1 || parts.length > 2 || !uuid.test(requestId) || !/^[0-9a-f]{64}$/.test(supplied) ||
          (quoteId !== undefined && !/^[\w-]{1,64}$/.test(quoteId))) return;
      const expected = Buffer.from(mac(session, marketId, parts), "hex");
      if (timingSafeEqual(Buffer.from(supplied, "hex"), expected)) return { requestId, quoteId };
    },
    state(value: string | undefined, userId: string, marketId: string) {
      const data = cookies.verify(TRADE_COOKIE, value, QUOTE_SECONDS);
      if (data?.userId !== userId || data.marketId !== marketId) return;
      const age = now() - (data.issuedAt as number);
      return isPanelState(data.state, userId, marketId, age) ? data.state : undefined;
    },
    save: (userId: string, marketId: string, state: TradePanelState) =>
      cookies.sign(TRADE_COOKIE, { userId, marketId, state }, QUOTE_SECONDS, marketPath(marketId)),
  };
}

type TradeConfig = Pick<ReturnType<typeof siteConfig>, "origin" | "secret" | "action">;
type RevisionReader = (force?: boolean) => { value: State; fallback: boolean };
type TradeRequest = Parameters<ReturnType<typeof createActionForm>["read"]>[0] & { method?: string };
type Viewer = { userId: string; session: string; marketId: string; cookie: string | undefined };

export function createTradeActions(config: TradeConfig, now: () => number, log: (line: string) => void, fetchAction?: typeof fetch) {
  const client = config.action && tradeClient(config.action, now, log, fetchAction);
  if (!client) return;
  const allowTrade = actionThrottle(now);
  const throttled = (userId: string) => allowTrade(userId) > 0;
  return {
    quote: (userId: string, requestId: string, order: TradeOrder) =>
      throttled(userId) ? undefined : client.quote(userId, requestId, order),
    confirm: (userId: string, requestId: string, quoteId: string, marketId: string) =>
      throttled(userId) ? undefined : client.confirm(userId, requestId, quoteId, marketId),
  };
}

export function createTradeRoute(
  config: TradeConfig, readState: RevisionReader, now: () => number, log: (line: string) => void,
  options: { fetchAction?: typeof fetch; wait?: (ms: number) => Promise<unknown>; actions?: ReturnType<typeof createTradeActions> } = {},
) {
  const actions = options.actions ?? createTradeActions(config, now, log, options.fetchAction);
  const form = createActionForm(config);
  const forms = tradeForms(config.secret, now);
  const reply = (status: number, headers: AuthResponse["headers"] = {}): AuthResponse => ({ status, headers, body: "" });

  return async (request: TradeRequest, { userId, session, marketId, cookie }: Viewer): Promise<AuthResponse> => {
    if (!actions) return reply(404);
    if (request.method !== "POST") return reply(405, { Allow: "POST" });
    const fields = await form.read(request, session);
    if (!(fields instanceof Map)) return fields;
    const token = forms.read(session, marketId, fields.get("request"));
    if (!token) return reply(403);
    const expected = token.quoteId === undefined ? quoteFields : confirmFields;
    if (fields.size !== expected.length || !expected.every(name => fields.has(name))) return reply(400);
    const location = `${marketPath(marketId)}#trade`;
    const show = (state: TradePanelState) => reply(303, { Location: location, "Set-Cookie": forms.save(userId, marketId, state) });
    let result: TradeResult | undefined;
    if (token.quoteId === undefined) {
      const trade = fields.get("trade");
      const side = fields.get("side") ?? "";
      const amount = fields.get("amount") ?? "";
      if ((trade !== "buy" && trade !== "sell") || !side || side.length > 100) return reply(400);
      const count = /^\d+(?:\.0*)?$/.test(amount) ? Number(amount) : 0;
      if (!Number.isSafeInteger(count) || count < 1) return show({ kind: "notice", text: "Enter a whole number above 0." });
      result = await actions.quote(userId, token.requestId, { marketId, trade, side, amount: count });
    } else {
      result = await actions.confirm(userId, token.requestId, token.quoteId, marketId);
    }
    if (!result) return show({ kind: "notice", text: "Too many trades. Try again in a minute." });

    switch (result.kind) {
      case "quoted":
      case "requoted":
        return show({ kind: "quote", quote: result.quote, refreshed: result.kind === "requoted" });
      case "filled": {
        const filled = { kind: "filled", quote: result.quote, balance: result.balance } as const;
        const catchingUp = () => forms.save(userId, marketId, { ...filled, catchingUp: true });
        const redirect = await redirectAfterActionWrite(result.revision, readState, catchingUp, { location, wait: options.wait })
          .catch((error: Error) => {
            log(`Trade snapshot unavailable after fill: ${error.message}`);
            return { status: 303, body: "", headers: { Location: location, "Set-Cookie": catchingUp() } };
          });
        return { ...redirect, headers: { "Set-Cookie": forms.save(userId, marketId, filled), ...redirect.headers } };
      }
      case "refused":
        return show({ kind: "notice", text: result.text });
      case "failed": {
        const pending = forms.state(cookie, userId, marketId);
        const text = token.quoteId === undefined ? "Couldn't get a quote. Try again." : "Trade failed. Nothing changed.";
        return show(pending?.kind === "quote" && pending.quote.id === token.quoteId ? { ...pending, notice: text } : { kind: "notice", text });
      }
      case "outcome-unknown":
        return show({ kind: "notice", text: token.quoteId === undefined ? "Couldn't get a quote. Try again."
          : "Couldn't confirm the trade. Check your position before trading again." });
    }
  };
}
