import { getEntry, isMarketId, linkState, marketLinks, status } from "@monyo-markets/contract";
import type { Market, MarketLink, Quote, State } from "@monyo-markets/contract";
import type { BonyoBetCard, BonyoMarketDetails } from "./bonyo-chat-shared.ts";
import { tradeForms } from "./trade-route.ts";
import type { createTradeActions } from "./trade-route.ts";

const confirmationLifetime = 300_000;
const sessionLimit = 4096;
export const clarifyBet = "Which market, side, and amount did you mean?";
export const reloadToBet = "Reload to bet.";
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

export function bonyoMarketDetails({ question, condition, legs }: Pick<Market, "question" | "condition" | "legs">, markets: State["markets"]): BonyoMarketDetails {
  const details = (link: MarketLink) => {
    const market = getEntry(markets, link.marketId);
    return { ...link, question: market?.deletedAt ? undefined : market?.question };
  };
  return { question, ...(condition && { condition: details(condition) }),
    ...(legs && { legs: legs.map(leg => ({ ...details(leg), status: linkState(leg, markets) })) }) };
}

export function createBonyoBets({ secret, actions }: BonyoTradeConfig, now: () => number, readState: () => State | Promise<State>) {
  const forms = tradeForms(secret, now, "bonyo");
  const active = new Map<string, Pending>();

  function saveQuote(session: string, { question, condition, legs }: BonyoMarketDetails, quote: Quote, refreshed = false): BetResponse {
    const { marketId, id, side, amount, shares, credits, redeemed, fee } = quote;
    const token = forms.token(session, marketId, id);
    const card = { kind: "quote", marketId, question, side, amount, shares, credits, redeemed, token, refreshed,
      ...(fee && { fee }), ...(condition && { condition }), ...(legs && { legs }) } as const;
    active.set(session, { card, marketId, token, expiresAt: now() + confirmationLifetime });
    return { status: 200, card, reply: refreshed ? "Quote refreshed. Place this bet?" : "Place this bet?" };
  }

  return {
    async propose({ userId, session }: BonyoPlayer, buy: NonNullable<ReturnType<typeof parseBuy>>, state: State, feeAware: boolean): Promise<BetResponse> {
      const market = getEntry(state.markets, buy.marketId);
      if (!session || !market || status(market, now()) !== "open" ||
          market.excludedIds.includes(userId) || !(market.choices ?? ["YES", "NO"]).includes(buy.side) ||
          marketLinks(market).some(link => getEntry(state.markets, link.marketId)?.excludedIds.includes(userId))) {
        return { status: 200, reply: clarifyBet };
      }
      if (active.size >= sessionLimit) {
        for (const [key, entry] of active) {
          if (entry.expiresAt <= now() && !entry.confirmation) active.delete(key);
        }
        if (active.size >= sessionLimit && !active.has(session)) return { status: 200, reply: throttled };
      }
      const previous = active.get(session);
      if (previous?.confirmation) return { status: 200, reply: "Your bet is being checked." };
      const token = forms.token(session, buy.marketId);
      const request = forms.read(session, buy.marketId, token)!;
      const result = await actions.quote(userId, request.requestId, buy);
      if (!result) return { status: 200, reply: throttled };
      if (result.kind === "refused") return { status: 200, reply: result.text };
      if (result.kind !== "quoted" || result.quote.trade !== "buy" ||
          result.quote.side !== buy.side || result.quote.amount !== buy.amount) return { status: 200, reply: clarifyBet };
      if (result.quote.fee && !feeAware) return { status: 200, reply: reloadToBet };
      if (active.get(session) !== previous || previous?.confirmation ||
          (!previous && active.size >= sessionLimit)) return { status: 200, reply: stale };
      return saveQuote(session, bonyoMarketDetails(market, state.markets), result.quote);
    },
    async decide({ userId, session }: BonyoPlayer, decision: "yes" | "no", token: string, feeAware: boolean): Promise<BetResponse> {
      const entry = session && active.get(session);
      if (!session || !entry || entry.token !== token || entry.expiresAt <= now()) return { status: 409, reply: stale };
      const request = forms.read(session, entry.marketId, token);
      if (!request?.quoteId) return { status: 403, reply: stale };
      if (decision === "no") {
        if (entry.confirmation || entry.card.kind === "filled") return { status: 409, reply: "This bet was already submitted." };
        active.delete(session);
        return { status: 200, reply: entry.uncertain ? "Check your position before trading again." : "Bet cancelled." };
      }
      if (entry.card.fee && !feeAware) return { status: 409, reply: reloadToBet };
      if (entry.card.kind === "filled") return { status: 200, reply: "Bet filled.", card: entry.card };
      if (entry.confirmation) return entry.confirmation;
      const confirmation = actions.confirm(userId, request.requestId, request.quoteId, entry.marketId);
      if (!confirmation) return { status: 429, reply: throttled, card: entry.card };
      entry.confirmation = confirmation.then(async result => {
        if (result.kind === "filled") {
          const { marketId, side, amount, shares, credits, redeemed, fee } = result.quote;
          const { question, condition, legs } = entry.card;
          entry.card = { kind: "filled", question, marketId, side, amount, shares, credits, redeemed, balance: result.balance,
            ...(fee && { fee }), ...(condition && { condition }), ...(legs && { legs }) };
          return { status: 200, reply: "Bet filled.", card: entry.card };
        }
        if (result.kind === "requoted") {
          if (!entry.card.condition && !entry.card.legs) return saveQuote(session, entry.card, result.quote, true);
          const { markets } = await readState();
          const market = getEntry(markets, entry.marketId);
          return saveQuote(session, market ? bonyoMarketDetails(market, markets) : entry.card, result.quote, true);
        }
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
