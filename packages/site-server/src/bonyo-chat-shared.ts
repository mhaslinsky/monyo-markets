import type { linkState, MarketLink } from "@monyo-markets/contract";

export const bonyoFallback = "I lost my train of thought. Try again.";
export const bonyoBodyLimit = 8 * 1024;
export const bonyoMessageLimit = 500;
export const bonyoHistoryLimit = 6;

export type BonyoTurn = { role: "player" | "bonyo"; text: string };

export type BonyoMarketDetails = {
  question: string;
  condition?: MarketLink & { question?: string };
  legs?: (MarketLink & { question?: string; status: ReturnType<typeof linkState> })[];
};

type BetDetails = BonyoMarketDetails & {
  marketId: string;
  side: string;
  amount: number;
  shares: number;
  credits: number;
  fee?: number;
  redeemed?: number;
};

export type BonyoBetCard = BetDetails & (
  | { kind: "quote"; token: string; refreshed: boolean }
  | { kind: "filled"; balance: number }
);
