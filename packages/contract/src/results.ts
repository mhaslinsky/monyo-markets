import { leadingOutcomes } from "./lobby.ts";
import { getEntry, isChoiceList } from "./state.ts";
import type { Market, MarketView, Position, State } from "./state.ts";
import { positions, view } from "./views.ts";

export type ViewerResult = { kind: "win" | "loss" | "even" | "void" | "none"; net: number };
type Odds = { label: string; price: number; color: string };
export type Result = {
  market: MarketView;
  settledAt: number;
  kind: "bin" | "choice" | "void";
  odds: Odds[];
  winner?: Odds;
  badge?: "favorite" | "upset";
  paid: number;
  viewer: ViewerResult;
};

export const signed = new Intl.NumberFormat("en-US", { signDisplay: "exceptZero" });
export const settlementDate = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
export const resultFilters = [["all", "All"], ["bin", "Yes/No"], ["choice", "Multiple choice"], ["void", "Void"]] as const;

function timestamp(value: string | undefined) {
  const parsed = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : -Infinity;
}

export function settledNetCredits(position: Pick<Position, "netCredits">) {
  if (!Number.isSafeInteger(position.netCredits)) throw new Error("Invalid settled credits");
  return position.netCredits;
}

function viewerResult(state: State, raw: Market, viewer: string, now: number): ViewerResult {
  const holding = positions({ ...state, markets: { [raw.id]: raw } }, viewer, now)[0];
  if (!holding) return { kind: "none", net: 0 };
  if (raw.settlement?.status === "voided") return { kind: "void", net: 0 };
  const net = settledNetCredits(holding);
  return { kind: net > 0 ? "win" : net < 0 ? "loss" : "even", net };
}

function resultFor(state: State, raw: Market, market: MarketView, viewer: string, now: number): Result {
  const settlement = market.settlement;
  if (!settlement) throw new Error("Missing settlement");
  const labels = market.choices ?? ["YES", "NO"];
  const odds = settlement.status === "voided" ? [] : labels.map((label, index) => {
    const price = getEntry(market.priceBasisPoints, label);
    if (price === undefined || !Number.isInteger(price) || price < 0 || price > 10_000) {
      throw new Error("Invalid closing price");
    }
    return { label, price, color: market.choices ? `choice-${index + 1}` : label === "YES" ? "res-yes" : "res-no" };
  });
  if (odds.length && odds.reduce((total, item) => total + item.price, 0) !== 10_000) throw new Error("Invalid closing prices");
  const winner = settlement.status === "resolved" ? odds.find(({ label }) => label === settlement.winner) : undefined;
  if (!winner && settlement.status !== "voided") throw new Error("Invalid winning outcome");
  const paid = winner ? getEntry(market.outstanding, winner.label) : 0;
  if (paid === undefined || !Number.isSafeInteger(paid) || paid < 0) throw new Error("Invalid credits paid");
  const leaders = winner ? leadingOutcomes(market) : [];
  const badge = !winner ? undefined
    : !leaders.includes(winner.label) ? "upset"
    : leaders.length === 1 ? "favorite" : undefined;
  return {
    market, settledAt: timestamp(settlement.settledAt), kind: winner ? market.choices ? "choice" : "bin" : "void",
    odds, winner, badge, paid,
    viewer: viewerResult(state, raw, viewer, now),
  };
}

export function settledResults(state: State, viewer: string, now: number, logError: (id: string, error: unknown) => void) {
  const views: MarketView[] = [];
  const results: Result[] = [];
  let dropped = 0;
  for (const [id, raw] of Object.entries(state.markets)) {
    if (raw.deletedAt) continue;
    try {
      if (typeof raw.question !== "string" || typeof raw.id !== "string" ||
          (raw.choices !== undefined && !isChoiceList(raw.choices))) {
        throw new Error("Invalid market text");
      }
      const market = view(raw, now);
      if (market.settlement) results.push(resultFor(state, raw, market, viewer, now));
      else views.push(market);
    } catch (error) {
      dropped++;
      logError(id, error);
    }
  }
  results.sort((left, right) =>
    right.settledAt - left.settledAt || timestamp(right.market.createdAt) - timestamp(left.market.createdAt));
  return { views, results, dropped };
}

export function recapTotals(results: Result[]) {
  const counts = { win: 0, loss: 0, even: 0, void: 0, none: 0 };
  let net = 0;
  for (const { viewer } of results) {
    counts[viewer.kind]++;
    net += viewer.net;
  }
  return { counts, net };
}

export function closingOdds(odds: Odds[], winner: Odds) {
  return [winner, ...odds.filter((item) => item !== winner).sort((left, right) => right.price - left.price)];
}
