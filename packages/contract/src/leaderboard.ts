import type { SiteProfile } from "./profiles.ts";
import type { LeaderboardRow, State } from "./state.ts";
import { leaderboard } from "./views.ts";

type Profiles = ReadonlyMap<string, SiteProfile>;
export type LogError = (id: string, error: unknown) => void;
export type PlayerStanding = LeaderboardRow & { name: string; balance: number; rank: number };
export type PlayerBalance = Pick<PlayerStanding, "userId" | "name" | "balance" | "bankruptcyCount">;

export const bustLine = 50;
const number = new Intl.NumberFormat("en-US");

function standings(state: State, logError: LogError): LeaderboardRow[] {
  try {
    return leaderboard(state);
  } catch {
    return Object.entries(state.players).flatMap(([userId, player]) => {
      try {
        return leaderboard({ ...state, players: { [userId]: player } });
      } catch (error) {
        logError(userId, error);
        return [];
      }
    }).sort((left, right) => right.equity - left.equity || (left.userId < right.userId ? -1 : 1));
  }
}

export function leaderboardStandings(state: State, profiles: Profiles, logError: LogError) {
  const players = new Map(Object.entries(state.players).map(([userId, { balance, bankruptcyCount }]) =>
    [userId, { userId, name: profiles.get(userId)?.name ?? userId, balance, bankruptcyCount }]));
  const rows = standings(state, logError).map((row, index): PlayerStanding => ({
    ...players.get(row.userId)!, ...row, rank: index + 1,
  }));
  const unranked = players.size - rows.length;
  return { players, rows, unranked };
}

export function underLine(player: PlayerBalance) {
  return player.balance < bustLine;
}

function equityGap(higher: PlayerStanding, lower: PlayerStanding) {
  return number.format(BigInt(higher.equity) - BigInt(lower.equity));
}

export function resetLabel(count: number) {
  return count === 1 ? "Busted" : count === 2 ? "Repeat offender" : "Frequent filer";
}

export function podiumGap(player: PlayerStanding, rows: PlayerStanding[]) {
  const neighbor = player.rank === 1 ? rows[1] : rows[player.rank - 2];
  return neighbor && (player.equity === neighbor.equity ? "Tied" : player.rank === 1
    ? `Leads by ${equityGap(player, neighbor)}` : `${equityGap(neighbor, player)} back`);
}

export function rankingCaption(player: PlayerStanding, previous: PlayerStanding, self: boolean) {
  const gap = equityGap(previous, player);
  const firstName = previous.name.trim().split(/\s+/)[0];
  return previous.equity === player.equity ? "Tied"
    : self ? `${gap} to tie ${firstName}` : `${gap} back`;
}

export function courtResets(players: PlayerBalance[]) {
  const resetters = players.filter((player) => player.bankruptcyCount > 0).sort((left, right) =>
    right.bankruptcyCount - left.bankruptcyCount || left.userId.localeCompare(right.userId));
  const resets = resetters.reduce((total, player) => total + BigInt(player.bankruptcyCount), 0n);
  return { resetters, resets };
}
