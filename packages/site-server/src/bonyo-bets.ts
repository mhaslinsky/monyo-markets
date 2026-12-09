import { getEntry, isMarketId, status } from "@monyo-markets/contract";
import type { Quote, State } from "@monyo-markets/contract";
import type { BonyoBetCard } from "./bonyo-chat-shared.ts";
import { tradeForms } from "./trade-route.ts";
import type { createTradeActions } from "./trade-route.ts";

const confirmationLifetime = 300_000;
const sessionLimit = 4096;
export const clarifyBet = "Which market, side, and amount did you mean?";
const throttled = "Too many trades. Try again in a minute.";
const stale = "Ask Bonyo for a new quote.";

export type BonyoPlayer = { userId: string; session?: string };
export type BonyoTradeConfig = { secret: string; actions: NonNullable<ReturnType<typeof createTradeActions>> };
type BetResponse = { status: number; reply: string; card?: BonyoBetCard };
type Pending = {
  token: string;
  marketId: string;
  expiresAt: number;
  card: BonyoBetCard;
  confirmation?: Promise<BetResponse>;
  uncertain?: boolean;
};

export function parseBuy(value: unknown) {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 3 ||
      !("marketId" in value) || typeof value.marketId !== "string" || !isMarketId(value.marketId) ||
      !("side" in value) || typeof value.side !== "string" ||
      !("amount" in value) || typeof value.amount !== "number" || !Number.isSafeInteger(value.amount) || value.amount < 1) return;
  return { marketId: value.marketId, side: value.side, amount: value.amount, trade: "buy" as const };
}

export function createBonyoBets({ secret, actions }: BonyoTradeConfig, now: () => number) {
  const forms = tradeForms(secret, now, "bonyo");
  const active = new Map<string, Pending>();

  function saveQuote(session: string, question: string, quote: Quote, refreshed = false): BetResponse {
    const { marketId, id, side, amount, shares, credits, redeemed } = quote;
    const token = forms.token(session, marketId, id);
    const card = { kind: "quote", marketId, question, side, amount, shares, credits, redeemed, token, refreshed } as const;
    active.set(session, { card, marketId, token, expiresAt: now() + confirmationLifetime });
    return { status: 200, card, reply: refreshed ? "Quote refreshed. Place this bet?" : "Place this bet?" };
  }

  return {
    async propose({ userId, session }: BonyoPlayer, buy: NonNullable<ReturnType<typeof parseBuy>>, state: State): Promise<BetResponse> {
      const market = getEntry(state.markets, buy.marketId);
      const balance = getEntry(state.players, userId)?.balance ?? 1000;
      if (!session || !market || status(market, now()) !== "open" ||
          market.excludedIds.includes(userId) || !(market.choices ?? ["YES", "NO"]).includes(buy.side) || buy.amount > balance) {
        return { status: 200, reply: clarifyBet };
      }
      const previous = active.get(session);
      if (previous?.confirmation) return { status: 200, reply: "Your bet is being checked." };
      if (active.size >= sessionLimit) {
        for (const [key, entry] of active) {
          if (entry.expiresAt <= now() && !entry.confirmation) active.delete(key);
        }
        if (active.size >= sessionLimit && !active.has(session)) return { status: 200, reply: throttled };
      }
      const token = forms.token(session, buy.marketId);
      const request = forms.read(session, buy.marketId, token)!;
      const result = await actions.quote(userId, request.requestId, buy);
      if (!result) return { status: 200, reply: throttled };
      if (result.kind !== "quoted" || result.quote.trade !== "buy" ||
          result.quote.side !== buy.side || result.quote.amount !== buy.amount) return { status: 200, reply: clarifyBet };
      if (active.get(session) !== previous || previous?.confirmation ||
          (!previous && active.size >= sessionLimit)) return { status: 200, reply: stale };
      return saveQuote(session, market.question, result.quote);
    },
    async decide({ userId, session }: BonyoPlayer, decision: "yes" | "no", token: string): Promise<BetResponse> {
      const entry = session && active.get(session);
      if (!session || !entry || entry.token !== token || entry.expiresAt <= now()) return { status: 409, reply: stale };
      const request = forms.read(session, entry.marketId, token);
      if (!request?.quoteId) return { status: 403, reply: stale };
      if (decision === "no") {
        if (entry.confirmation || entry.card.kind === "filled") return { status: 409, reply: "This bet was already submitted." };
        active.delete(session);
        return { status: 200, reply: entry.uncertain ? "Check your position before trading again." : "Bet cancelled." };
      }
      if (entry.card.kind === "filled") return { status: 200, reply: "Bet filled.", card: entry.card };
      if (entry.confirmation) return entry.confirmation;
      const confirmation = actions.confirm(userId, request.requestId, request.quoteId, entry.marketId);
      if (!confirmation) return { status: 429, reply: throttled, card: entry.card };
      entry.confirmation = confirmation.then(result => {
        if (result.kind === "filled") {
          const { marketId, side, amount, shares, credits, redeemed } = result.quote;
          entry.card = { kind: "filled", question: entry.card.question, marketId, side, amount, shares, credits, redeemed, balance: result.balance };
          return { status: 200, reply: "Bet filled.", card: entry.card };
        }
        if (result.kind === "requoted") return saveQuote(session, entry.card.question, result.quote, true);
        if (result.kind === "refused") {
          active.delete(session);
          return { status: 409, reply: result.text };
        }
        if (result.kind === "outcome-unknown") entry.uncertain = true;
        return { status: 503, card: entry.card,
          reply: entry.uncertain ? "Check your position before trading again." : "Trade failed. Try again." };
      }).finally(() => { delete entry.confirmation; });
      return entry.confirmation;
    },
  };
}
