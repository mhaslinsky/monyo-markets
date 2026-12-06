import { DEFAULT_BANKRUPTCY_THRESHOLD, getEntry } from "./state.ts";
import type { LeaderboardRow, MarketView, Position, State } from "./state.ts";
import { leaderboard, view } from "./views.ts";
import { lobbyMarkets } from "./lobby.ts";
import type { SiteProfile } from "./profiles.ts";

export const credits = new Intl.NumberFormat("en-US");
export const signedCredits = new Intl.NumberFormat("en-US", { signDisplay: "exceptZero" });
export const easternDate = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
export const startingBalance = 1000;

export const results = {
  won: { label: "Won", form: "W", title: "Win" },
  lost: { label: "Lost", form: "L", title: "Loss" },
  void: { label: "Void", form: "V", title: "Void" },
  even: { label: "Even", form: "E", title: "Broke even" },
};

export type Profiles = ReadonlyMap<string, SiteProfile>;
export type LogError = (id: string, error: unknown) => void;
export type Holding = Position & Pick<MarketView, "choices">;
export type Settled = { market: MarketView; position: Holding; result: keyof typeof results; date: number };
export type OpenMarket = ReturnType<typeof lobbyMarkets>[number];

export const netClass = (net: number | bigint) => net > 0 ? "pf-pos" : net < 0 ? "pf-neg" : "";

export function holdings(position: Holding) {
  return (position.choices ?? ["YES", "NO"]).flatMap((label, index) => {
    const count = position.shares[label];
    return count > 0 ? [{ label, count, color: position.choices ? `s-choice choice-${index + 1}` :
      label === "YES" ? "s-yes" : "s-no" }] : [];
  });
}

function settledPositions(entries: MarketView[], byMarket: ReadonlyMap<MarketView, Holding>): Settled[] {
  return entries.flatMap((market): Settled[] => {
    if (!market.settlement) return [];
    const position = byMarket.get(market);
    if (!position) return [];
    const result = market.settlement.status === "voided" ? "void" :
      position.netCredits > 0 ? "won" : position.netCredits < 0 ? "lost" : "even";
    return [{ market, position, result, date: Date.parse(market.settlement.settledAt ?? "") }];
  }).sort((left, right) => (Number.isFinite(right.date) ? right.date : -Infinity) -
    (Number.isFinite(left.date) ? left.date : -Infinity) ||
    Date.parse(right.market.closeAt) - Date.parse(left.market.closeAt));
}

function equityGap(row: LeaderboardRow, other: LeaderboardRow, ahead: string | null) {
  const gap = BigInt(row.equity) - BigInt(other.equity);
  if (ahead) return gap === 0n ? `Tied with ${ahead}` : `${credits.format(-gap + 1n)} to pass ${ahead}`;
  if (gap === 0n) return "Tied with you";
  return gap > 0n ? `${credits.format(gap)} ahead of you` : `${credits.format(-gap)} behind you`;
}

export function bustMeterValues(balance: number) {
  const bustLine = DEFAULT_BANKRUPTCY_THRESHOLD;
  const max = Math.max(startingBalance, balance);
  const fill = Math.max(0, balance) / max * 1000;
  const mark = bustLine / max * 1000;
  const gap = BigInt(balance) - BigInt(bustLine);
  return { bustLine, max, fill, mark, gap };
}

export function playerCardValues(state: State, viewer: string, subject: string, profiles: Profiles,
  board: LeaderboardRow[] | undefined) {
  const own = viewer === subject;
  const player = getEntry(state.players, subject);
  const balance = player?.balance ?? startingBalance;
  const name = profiles.get(subject)?.name ?? subject;
  const rankIndex = board?.findIndex((entry) => entry.userId === subject) ?? -1;
  const row = board?.[rankIndex];
  const ahead = board?.[rankIndex - 1];
  const viewerRow = board?.find((entry) => entry.userId === viewer);
  const comparison = own ? ahead : viewerRow ?? (board && { userId: viewer, equity: startingBalance, bankruptcyCount: 0 });
  const gap = row && comparison ? equityGap(row, comparison,
    own ? profiles.get(comparison.userId)?.name ?? comparison.userId : null) : "";
  const rank = row ? `Rank ${rankIndex + 1} of ${board?.length}` : board ? "Unranked" : "Rank unavailable";
  const bankruptcies = player?.bankruptcyCount ?? 0;
  return { own, balance, name, rankIndex, row, gap, rank, bankruptcies };
}

export function openPositionRows(entries: OpenMarket[], byMarket: ReadonlyMap<MarketView, Holding>) {
  return [...entries].sort((left, right) => Number(left.status === "locked") - Number(right.status === "locked") ||
    left.remaining - right.remaining).flatMap((entry) => {
    const position = byMarket.get(entry.market);
    if (!position) return [];
    const shares = holdings(position);
    return shares.length ? [{ entry, position, shares }] : [];
  });
}

export function profileView(state: State, subject: string, own: boolean, now: number, logError: LogError) {
  const byMarket = new Map<MarketView, Holding>();
  const summaries = Object.values(state.markets).flatMap((market) => {
    try {
      const summary = view(market, now);
      if (own || market.settlement) {
        const position = getEntry(market.positions, subject);
        if (position) byMarket.set(summary, { ...position, choices: summary.choices });
      }
      return [summary];
    } catch (error) {
      logError(market.id, error);
      return [];
    }
  });
  const entries = lobbyMarkets(state, now, summaries);
  const history = settledPositions(summaries, byMarket);
  const settled = history.reduce((net, { position }) => net + BigInt(position.netCredits), 0n);
  let board: LeaderboardRow[] | undefined;
  try {
    board = leaderboard(state);
  } catch (error) {
    logError("leaderboard", error);
  }
  return { byMarket, entries, history, settled, board };
}
