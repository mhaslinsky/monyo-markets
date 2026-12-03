import type { Shares, Side } from "./pricing.ts";

export const schemaVersion = 1;

export type JobDeclaration = "not-about-a-job" | "about-my-own-job" | "about-someone-elses-job";
export type MarketStatus = "open" | "closed" | "resolved" | "voided";
export type Player = {
  balance: number;
  allowancePeriodStart: number;
  bankruptcyCount: number;
  bankruptcyMonth: string | null;
};
export type Position = { shares: Shares; netCredits: number };
export type Market = {
  id: string;
  creatorId: string;
  question: string;
  criteria: string;
  jobDeclaration: Exclude<JobDeclaration, "about-someone-elses-job">;
  createdAt: string;
  closeAt: string;
  earlyClosed: boolean;
  settlement: { status: "resolved"; winner: Side } | { status: "voided" } | null;
  liquidity: number;
  outstanding: Shares;
  positions: Record<string, Position>;
};
export type MarketView = Omit<Market, "positions" | "earlyClosed"> & {
  status: MarketStatus;
  priceBasisPoints: Shares;
};
export type Quote = {
  id: string;
  actorId: string;
  marketId: string;
  trade: "buy" | "sell";
  side: Side;
  amount: number;
  shares: number;
  credits: number;
  expiresAt: number;
};
export type PositionView = Position & { marketId: string; status: MarketStatus };
export type LeaderboardRow = { userId: string; equity: number; bankruptcyCount: number };

export type Results = {
  create: MarketView;
  close: MarketView;
  resolve: MarketView;
  void: MarketView;
  quote: Quote;
  confirm: { kind: "requoted"; quote: Quote } | { kind: "filled"; quote: Quote; balance: number };
  bankrupt: Player;
  balance: Player;
  positions: PositionView[];
  market: MarketView;
  markets: MarketView[];
  leaderboard: LeaderboardRow[];
};

export type State = {
  schemaVersion: typeof schemaVersion;
  players: Record<string, Player>;
  markets: Record<string, Market>;
  quotes: Record<string, { quote: Quote; shareGap: number }>;
  interactions: Record<string, { actorId: string; action: keyof Results; result: Results[keyof Results] }>;
};

export function emptyState(): State {
  return { schemaVersion, players: {}, markets: {}, quotes: {}, interactions: {} };
}

export function getEntry<TValue>(entries: Record<string, TValue>, key: string): TValue | undefined {
  return Object.hasOwn(entries, key) ? entries[key] : undefined;
}

export function putEntry<TValue>(entries: Record<string, TValue>, key: string, value: TValue): void {
  Object.defineProperty(entries, key, { value, enumerable: true, configurable: true, writable: true });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseState(bytes: Buffer): State {
  const state: unknown = JSON.parse(bytes.toString("utf8"));
  if (!isRecord(state) || state.schemaVersion !== schemaVersion) {
    throw new Error("Unknown state schema version");
  }
  for (const field of ["players", "markets", "quotes", "interactions"]) {
    if (!isRecord(state[field])) throw new Error(`Invalid state field: ${field}`);
  }
  return state as State;
}
