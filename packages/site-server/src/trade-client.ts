import { createHmac, hkdfSync } from "node:crypto";
import { isValidRedemption } from "@monyo-markets/contract";
import type { Quote } from "@monyo-markets/contract";
import type { siteActionConfig } from "./actions.ts";

const ACTION_TIMEOUT = 2000;

/** `amount` is the engine's Trade.amount: credits to spend on a buy, shares to sell on a sell. */
export type TradeOrder = { marketId: string; trade: "buy" | "sell"; side: string; amount: number };

export type TradeResult =
  | { kind: "quoted" | "requoted"; quote: Quote; revision: number }
  | { kind: "filled"; quote: Quote; balance: number; revision: number }
  | { kind: "refused"; text: string; status: number; retryAfter: string }
  | { kind: "failed" }
  | { kind: "outcome-unknown" };

const safe = (value: unknown, min = 0): value is number => Number.isSafeInteger(value) && (value as number) >= min;

export function isQuoteFor(value: unknown, actorId: string): value is Quote {
  const quote = value as Partial<Quote> | null;
  return typeof quote?.id === "string" && /^[\w-]{1,64}$/.test(quote.id) && quote.actorId === actorId &&
    typeof quote.marketId === "string" && (quote.trade === "buy" || quote.trade === "sell") &&
    typeof quote.side === "string" && quote.side.length > 0 && quote.side.length <= 100 &&
    (quote.marketKind === undefined || quote.marketKind === "choice") &&
    isValidRedemption(quote.redeemed, quote.trade, quote.marketKind === undefined &&
      (quote.side === "YES" || quote.side === "NO")) &&
    safe(quote.amount, 1) && safe(quote.shares, 1) && safe(quote.credits) && safe(quote.expiresAt);
}

export function tradeClient(
  config: NonNullable<ReturnType<typeof siteActionConfig>>, now: () => number,
  log: (line: string) => void, fetchAction = fetch,
) {
  const key = Buffer.from(hkdfSync("sha256", config.secret, "", "monyo action channel v1", 32));
  const url = config.url.href;

  function recordFailure(type: string, status?: number) {
    log(`Bot trade failed ${type}${status === undefined ? "" : ` status=${status}`}`);
  }

  async function send(action: Record<string, unknown>, accepted: TradeResult["kind"][], expectMarket?: string): Promise<TradeResult> {
    const body = JSON.stringify({ ...action, at: now() });
    const signature = createHmac("sha256", key).update("v1\nPOST\n/action\n").update(body).digest("hex");
    const signal = AbortSignal.timeout(ACTION_TIMEOUT);
    let response: Response | undefined;
    try {
      response = await fetchAction(url, {
        method: "POST", redirect: "error", signal, body,
        headers: { "Content-Type": "application/json", "X-Action-Signature": signature },
      });
      const result = await response.json();
      if (response.ok && accepted.includes(result?.kind) && safe(result.revision) &&
          isQuoteFor(result.quote, action.actorId as string) &&
          (expectMarket === undefined || result.quote.marketId === expectMarket)) {
        if (result.kind !== "filled") return { kind: result.kind, quote: result.quote, revision: result.revision };
        if (Number.isSafeInteger(result.balance)) {
          return { kind: "filled", quote: result.quote, balance: result.balance, revision: result.revision };
        }
      }
      if (!response.ok && result?.kind === "refused" && typeof result.text === "string" && result.text.length <= 256) {
        recordFailure("refused", response.status);
        const retryAfter = response.headers.get("Retry-After");
        return {
          kind: "refused", text: result.text, status: response.status,
          retryAfter: retryAfter && /^\d{1,5}$/.test(retryAfter) ? retryAfter : "1",
        };
      }
      if (result?.kind === "failed") {
        recordFailure("failed", response.status);
        return { kind: "failed" };
      }
      recordFailure(result?.kind === "outcome-unknown" ? "outcome-unknown" : "bad-response", response.status);
    } catch (error) {
      const timedOut = signal.aborted || (error instanceof DOMException && error.name === "TimeoutError");
      recordFailure(timedOut ? "timeout" : response ? "bad-response" : "network", response?.status);
    }
    return { kind: "outcome-unknown" };
  }

  return {
    quote: (actorId: string, requestId: string, order: TradeOrder) =>
      send({ kind: "quote", actorId, requestId, ...order }, ["quoted"], order.marketId),
    confirm: (actorId: string, requestId: string, quoteId: string, marketId: string) =>
      send({ kind: "confirm", actorId, requestId, quoteId }, ["filled", "requoted"], marketId),
  };
}
