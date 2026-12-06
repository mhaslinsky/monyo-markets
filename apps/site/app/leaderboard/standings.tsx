import { number } from "@monyo-markets/contract";
import type { SiteProfile } from "@monyo-markets/contract";
import {
  bustLine, courtResets, podiumGap, rankingCaption, resetLabel, underLine,
} from "@monyo-markets/contract/leaderboard";
import type { PlayerBalance, PlayerStanding } from "@monyo-markets/contract/leaderboard";
import { Fragment } from "react";
import { avatar, Coin, Flame } from "../lobby-cards.tsx";

type Profiles = ReadonlyMap<string, SiteProfile>;

const crown = <svg className="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  <path d="M3 7.5 7.6 11 12 4.5l4.4 6.5L21 7.5l-1.8 11H4.8z" /><rect x="4.8" y="19.5" width="14.4" height="2" rx="1" />
</svg>;
const gavel = <svg className="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
  strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
  <path className="lb-gavel-arm" d="m13.5 4.5 6 6M10.5 7.5l6 6M12 6l6 6M14.5 9.5 5 19" />
  <path d="M3.5 20.5h8" />
</svg>;
const skull = <svg className="i i-skull" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  <path fillRule="evenodd" d="M12 2.5c-4.7 0-8 3.2-8 7.7 0 2.5 1.1 4.3 2.8 5.3v2.6c0 .8.7 1.5 1.5 1.5h.9v1.4h1.6v-1.4h2.4v1.4h1.6v-1.4h.9c.8 0 1.5-.7 1.5-1.5v-2.6c1.7-1 2.8-2.8 2.8-5.3 0-4.5-3.3-7.7-8-7.7zM6.9 11.2a2.1 2.1 0 1 0 4.2 0 2.1 2.1 0 1 0-4.2 0zm6 0a2.1 2.1 0 1 0 4.2 0 2.1 2.1 0 1 0-4.2 0zM12 13.8l-1.2 2.1h2.4z" />
</svg>;

function ResetChip({ count }: { count: number }) {
  if (!count) return null;
  return <span className="bust-chip"><span className="lb-skulls">
    {Array.from({ length: Math.min(count, 3) }, (_skull, index) => <Fragment key={index}>{skull}</Fragment>)}
  </span>{`×${number.format(count)}`}<em>{resetLabel(count)}</em></span>;
}

const under = <span className="pill lb-bust-flag">{`Under ${bustLine}`}</span>;
const you = <span className="pill lb-you">You</span>;

function BustFlag({ player }: { player: PlayerBalance }) {
  return underLine(player) && <span className="pill lb-bust-flag"><Flame />{`Under ${bustLine}`}</span>;
}

function PlayerName({ userId, name }: Pick<PlayerBalance, "userId" | "name">) {
  return /^[UW][A-Z0-9]{2,}$/.test(userId) ? <a href={`/players/${userId}`}>{name}</a> : <span>{name}</span>;
}

function PodiumEntry({ player, rows, self, profiles }: {
  player: PlayerStanding; rows: PlayerStanding[]; self: boolean; profiles: Profiles;
}) {
  const gap = podiumGap(player, rows);
  return <div className={`pod pod-${player.rank}${self ? " is-me" : ""}`} role="listitem">
    {player.rank === 1 && <span className="pod-crown">{crown}</span>}
    <span className="pod-av">{avatar(player.userId, profiles)}</span>
    <span className="pod-name"><PlayerName userId={player.userId} name={player.name} />{self && <> {you}</>}</span>
    <span className="pod-eq">{number.format(player.equity)}</span>
    {gap && <span className="pod-sub">{gap}</span>}
    <ResetChip count={player.bankruptcyCount} /><BustFlag player={player} />
    <span className="pod-step"><b>{player.rank}</b></span>
  </div>;
}

function RankingRow({ player, previous, self, profiles }: {
  player: PlayerStanding; previous: PlayerStanding; self: boolean; profiles: Profiles;
}) {
  return <div className={`lrow${self ? " is-me" : ""}`} role="listitem">
    <span className="lrow-rank">{player.rank}</span>
    {avatar(player.userId, profiles)}
    <span className="lrow-mid">
      <span className="lrow-name"><PlayerName userId={player.userId} name={player.name} />{self && you}</span>
      <span className="lrow-meta">
        {self && <span className="lrow-bal"><Coin />{number.format(player.balance)}</span>}
        <ResetChip count={player.bankruptcyCount} /><BustFlag player={player} />
      </span>
    </span>
    <span className="lrow-r"><b className="lrow-eq">{number.format(player.equity)}</b>
      <small>{rankingCaption(player, previous, self)}</small></span>
  </div>;
}

export function LeaderboardHeading({ count, unranked = 0 }: { count?: number; unranked?: number }) {
  return <header className="lb-head">
    <span className="lb-kicker">{crown}Standings</span>
    <h1 className="h1">Leaderboard</h1>
    {count !== undefined && <p className="sub">
      {`${number.format(count)} ${count === 1 ? "player" : "players"} · Equity includes open positions`}
    </p>}
    {unranked > 0 && <p className="sub">{`${unranked} ${unranked === 1 ? "player" : "players"} couldn't be ranked.`}</p>}
  </header>;
}

export function Rankings({ rows, viewer, profiles, unranked }: {
  rows: PlayerStanding[]; viewer: string; profiles: Profiles; unranked: number;
}) {
  return <div>
    {rows.length > 0 ? <div className="podium" role="list" aria-label="Top players">
      {rows.slice(0, 3).map(player => <PodiumEntry key={player.userId}
        player={player} rows={rows} self={player.userId === viewer} profiles={profiles} />)}
    </div> : <p className="sub">{unranked ? "No ranks available" : "No players yet"}</p>}
    {rows.length > 3 && <div className="lb-list">
      <div className="lb-cols" aria-hidden="true"><span>#</span><span>Player</span><span>Equity</span></div>
      <div className="lb-rows" role="list" aria-label="Remaining standings">
        {rows.slice(3).map(player => <RankingRow key={player.userId}
          player={player} previous={rows[player.rank - 2]} self={player.userId === viewer} profiles={profiles} />)}
      </div>
    </div>}
  </div>;
}

export function Court({ players, profiles }: { players: PlayerBalance[]; profiles: Profiles }) {
  const { resetters, resets } = courtResets(players);
  return <aside className="lb-rail">
    <section className="court" aria-labelledby="court-h">
      <div className="court-top">
        <h2 id="court-h" className="lb-court-title">{gavel}Bankruptcy Court</h2>
        <span className="court-n"><b>{number.format(resets)}</b>{resets === 1n ? " reset, office-wide" : " resets, office-wide"}</span>
      </div>
      {resetters.length > 0 && <ol className="lb-reset-list">{resetters.map(player => <li key={player.userId}>
        <span className="lb-reset-player">{avatar(player.userId, profiles)}<span>{player.name}</span></span>
        <progress className="lb-reset-bar" aria-hidden="true" max={resetters[0].bankruptcyCount} value={player.bankruptcyCount} />
        <b>{`×${number.format(player.bankruptcyCount)}`}</b>
      </li>)}</ol>}
      {players.filter(underLine).map(({ name, userId }) => <p className="lb-brink" key={userId}><Flame />
        <span><b>{name}</b> {under}</span></p>)}
      <p className="court-note">Rank is based on equity.</p>
    </section>
  </aside>;
}
