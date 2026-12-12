import { number } from "@monyo-markets/contract";
import type { ResolvePlayer } from "@monyo-markets/contract";
import {
  bustLine, courtResets, podiumGap, rankingCaption, resetLabel, underLine,
} from "@monyo-markets/contract/leaderboard";
import type { PlayerBalance, PlayerStanding } from "@monyo-markets/contract/leaderboard";
import { Fragment } from "react";
import { Player, PlayerTitle } from "../player.tsx";
import { Coin, Flame } from "../lobby-cards.tsx";

const crown = <svg className="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  <path d="M3 7.5 7.6 11 12 4.5l4.4 6.5L21 7.5l-1.8 11H4.8z" /><rect x="4.8" y="19.5" width="14.4" height="2" rx="1" />
</svg>;
const gavel = <svg className="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
  strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
  <path className="origin-[5px_19px] animate-gavel-strike" d="m13.5 4.5 6 6M10.5 7.5l6 6M12 6l6 6M14.5 9.5 5 19" />
  <path d="M3.5 20.5h8" />
</svg>;
const skull = <svg className="i -mr-0.5 size-[13px]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  <path fillRule="evenodd" d="M12 2.5c-4.7 0-8 3.2-8 7.7 0 2.5 1.1 4.3 2.8 5.3v2.6c0 .8.7 1.5 1.5 1.5h.9v1.4h1.6v-1.4h2.4v1.4h1.6v-1.4h.9c.8 0 1.5-.7 1.5-1.5v-2.6c1.7-1 2.8-2.8 2.8-5.3 0-4.5-3.3-7.7-8-7.7zM6.9 11.2a2.1 2.1 0 1 0 4.2 0 2.1 2.1 0 1 0-4.2 0zm6 0a2.1 2.1 0 1 0 4.2 0 2.1 2.1 0 1 0-4.2 0zM12 13.8l-1.2 2.1h2.4z" />
</svg>;

const chip = "inline-flex items-center gap-[3px] rounded-[99px] bg-no-tint pr-[7px] pl-[5px] font-mono text-[11.5px] font-black text-no";
const rowChip = `${chip} h-[22px] whitespace-nowrap`;
const podiumChip = `${chip} mt-[3px] min-h-[22px] max-w-full flex-wrap justify-center py-[3px]`;

function ResetChip({ count, className }: { count: number; className: string }) {
  if (!count) return null;
  return <span className={className}><span className="inline-flex">
    {Array.from({ length: Math.min(count, 3) }, (_skull, index) => <Fragment key={index}>{skull}</Fragment>)}
  </span>{`×${number.format(count)}`}<em className="ml-[3px] font-sans text-[10px] tracking-[.06em] not-italic uppercase">{resetLabel(count)}</em></span>;
}

const bustFlag = "pill lb-bust-flag bg-no-tint text-no";
const under = <span className={bustFlag}>{`Under ${bustLine}`}</span>;
const you = <span className="pill bg-gold-fill text-[#2a1d00]">You</span>;

function BustFlag({ player }: { player: PlayerStanding }) {
  return underLine(player) && <span className={bustFlag}><Flame />{`Under ${bustLine}`}</span>;
}

const glow = "animate-row-glow";
const podiumPlace = {
  1: {
    place: "pod-1 col-2 row-1 [--lb-step-delay:300ms] [--medal:#ffc83d]",
    equity: "text-[27px] text-gold [text-shadow:0_0_18px_color-mix(in_srgb,var(--gold-fill)_40%,transparent)] wide:text-[34px]",
    step: "h-[78px] text-[40px] wide:h-[92px] wide:text-[48px]",
  },
  2: { place: "pod-2 col-1 row-1 [--lb-step-delay:150ms] [--medal:#c3cee0]", equity: "text-[21px] wide:text-[26px]",
    step: "h-14 text-[30px] wide:h-[66px] wide:text-[36px]" },
  3: { place: "pod-3 col-3 row-1 [--medal:#d98c4c]", equity: "text-[21px] wide:text-[26px]",
    step: "h-[42px] text-[26px] wide:h-12 wide:text-[30px]" },
} as const;
const medalRing = "[&_.av]:[box-shadow:0_0_0_3px_var(--surface),0_0_0_6px_var(--medal),0_0_26px_color-mix(in_srgb,var(--medal)_35%,transparent)]";
const stepRise = ["before:absolute before:inset-0 before:rounded-[inherit] before:animate-step-rise",
  "before:bg-[linear-gradient(180deg,color-mix(in_srgb,var(--medal)_30%,var(--surface)),var(--surface))]",
  "before:[box-shadow:inset_0_1.5px_0_color-mix(in_srgb,var(--medal)_75%,transparent)]"].join(" ");

function PodiumEntry({ player, rows, self, displayPlayer }: {
  player: PlayerStanding; rows: PlayerStanding[]; self: boolean; displayPlayer: ResolvePlayer;
}) {
  const display = displayPlayer(player.userId);
  const gap = podiumGap(player, rows);
  const { place, equity, step } = podiumPlace[player.rank as 1 | 2 | 3];
  return <div className={`pod ${place}${self ? ` is-me ${glow}` : ""} relative flex flex-col items-center gap-[3px] text-center text-text no-underline`}
    role="listitem">
    {player.rank === 1 && <span className="-mb-0.5 inline-flex animate-crown-bob text-[#ffc83d] [filter:drop-shadow(0_0_10px_rgba(255,200,61,.7))] [&_.i]:size-[30px]">{crown}</span>}
    <span className={`pod-av relative ${medalRing}`}><Player player={display} avatarOnly cosmetics /></span>
    <span className="pod-name mt-2.5 text-[13.5px]/[1.15] font-extrabold wrap-anywhere wide:text-[15px]">
      <Player player={display} nameOnly cosmetics />{self && <> {you}</>}</span>
    <PlayerTitle player={display} />
    <span className={`pod-eq font-mono font-extrabold tracking-[-.03em] wrap-anywhere ${equity}`}>{number.format(player.equity)}</span>
    {gap && <span className="pod-sub text-[11.5px] font-bold text-text-3">{gap}</span>}
    <ResetChip count={player.bankruptcyCount} className={podiumChip} /><BustFlag player={player} />
    <span className={`relative mt-2 grid w-full place-items-center rounded-t-[12px] font-mono font-black italic [color:color-mix(in_srgb,var(--medal)_70%,var(--text))] ${stepRise} ${step}`}>
      <b className="relative">{player.rank}</b></span>
  </div>;
}

const rowShape = "lrow grid min-h-[70px] grid-cols-[18px_40px_minmax(0,1fr)_fit-content(34%)] items-center gap-2 rounded-[14px] border py-2.5 pr-3.5 pl-2.5 no-underline";
const caption = "block text-[11.5px] font-bold";

function RankingRow({ player, previous, self, displayPlayer }: {
  player: PlayerStanding; previous: PlayerStanding; self: boolean; displayPlayer: ResolvePlayer;
}) {
  const display = displayPlayer(player.userId);
  const row = self ? `is-me ${glow} border-gold-line bg-me-row [box-shadow:var(--shadow),0_0_0_3px_var(--gold-tint)]`
    : "border-line bg-surface [box-shadow:var(--shadow)]";
  return <div className={`${rowShape} ${row}`} role="listitem">
    <span className={`text-center font-mono text-[17px] font-extrabold ${self ? "text-gold" : "text-text-3"}`}>{player.rank}</span>
    <Player player={display} avatarOnly cosmetics />
    <span>
      <span className="lrow-name flex flex-wrap items-center gap-[7px] text-[15px] font-extrabold wrap-anywhere">
        <Player player={display} nameOnly cosmetics />{self && you}</span>
      <PlayerTitle player={display} />
      <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-text-3">
        {self && <span className="lrow-bal inline-flex items-center gap-1 font-mono font-bold [&_.i-coin]:size-[13px]"><Coin />{number.format(player.balance)}</span>}
        <ResetChip count={player.bankruptcyCount} className={rowChip} /><BustFlag player={player} />
      </span>
    </span>
    <span className="min-w-0 text-right wrap-anywhere">
      <b className="lrow-eq block font-mono text-[21px] font-extrabold tracking-[-.03em] wrap-anywhere">{number.format(player.equity)}</b>
      <small className={`${caption} ${self ? "text-gold" : "text-text-3"}`}>{rankingCaption(player, previous, self)}
        {self && player.equity !== previous.equity && <Player player={displayPlayer(previous.userId)} nameOnly firstName />}</small></span>
  </div>;
}

export function LeaderboardHeading({ count, unranked = 0 }: { count?: number; unranked?: number }) {
  return <header className="mb-3">
    <span className="mb-2 inline-flex items-center gap-1.5 text-[11.5px] font-black tracking-[.16em] text-hype uppercase [&_.i]:size-[15px]">
      {crown}Standings</span>
    <h1 className="h1">Leaderboard</h1>
    {count !== undefined && <p className="sub">
      {`${number.format(count)} ${count === 1 ? "player" : "players"} · Equity includes open positions`}
    </p>}
    {unranked > 0 && <p className="sub">{`${unranked} ${unranked === 1 ? "player" : "players"} couldn't be ranked.`}</p>}
  </header>;
}

const podium = ["grid grid-cols-[minmax(0,1fr)_minmax(0,1.14fr)_minmax(0,1fr)] items-end gap-2 pt-2",
  "wide:gap-[18px] wide:overflow-hidden wide:rounded-[20px] wide:border wide:border-line wide:bg-podium-glow",
  "wide:px-7 wide:pt-[22px] wide:[box-shadow:var(--shadow)]"].join(" ");
const columns = "hidden grid-cols-[18px_40px_minmax(0,1fr)_auto] gap-3 pt-2 pr-3.5 pl-2.5 text-[11px] font-black tracking-[.12em] text-text-3 uppercase wide:grid";

export function Rankings({ rows, viewer, displayPlayer, unranked }: {
  rows: PlayerStanding[]; viewer: string; displayPlayer: ResolvePlayer; unranked: number;
}) {
  return <div>
    {rows.length > 0 ? <div className={podium} role="list" aria-label="Top players">
      {rows.slice(0, 3).map(player => <PodiumEntry key={player.userId}
        player={player} rows={rows} self={player.userId === viewer} displayPlayer={displayPlayer} />)}
    </div> : <p className="sub">{unranked ? "No ranks available" : "No players yet"}</p>}
    {rows.length > 3 && <div className="mt-2.5 flex flex-col gap-2">
      <div className={columns} aria-hidden="true"><span>#</span><span className="col-[2/4]">Player</span><span>Equity</span></div>
      <div className="grid gap-2" role="list" aria-label="Remaining standings">
        {rows.slice(3).map(player => <RankingRow key={player.userId}
          player={player} previous={rows[player.rank - 2]} self={player.userId === viewer} displayPlayer={displayPlayer} />)}
      </div>
    </div>}
  </div>;
}

const court = ["relative rounded-[16px] border border-transparent p-4 [box-shadow:var(--shadow)]",
  "bg-[linear-gradient(160deg,color-mix(in_srgb,var(--no-fill)_11%,var(--surface)),var(--surface)_60%)]",
  "after:pointer-events-none after:absolute after:-inset-px after:rounded-[inherit] after:border after:border-no-line after:animate-court-shake"].join(" ");

export function Court({ players, rows, displayPlayer }: {
  players: PlayerBalance[]; rows: PlayerStanding[]; displayPlayer: ResolvePlayer;
}) {
  const { resetters, resets } = courtResets(players);
  const underLineIds = new Set(rows.filter(underLine).map(({ userId }) => userId));
  return <aside className="lb-rail wide:sticky wide:top-[122px]">
    <section className={court} aria-labelledby="court-h">
      <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-x-2.5 gap-y-1.5">
        <h2 id="court-h" className="flex items-center gap-[7px] text-[12px] font-black tracking-[.12em] text-no uppercase">{gavel}Bankruptcy Court</h2>
        <span className="text-[12.5px] text-text-2"><b className="mr-0.5 font-mono text-[22px] text-text">{number.format(resets)}</b>
          {resets === 1n ? " reset, office-wide" : " resets, office-wide"}</span>
      </div>
      {resetters.length > 0 && <ol className="m-0 flex list-none flex-col gap-2.5 p-0">{resetters.map(player =>
        <li key={player.userId} className="grid grid-cols-[minmax(0,1fr)_84px_auto] items-center gap-2.5 text-[13.5px] font-bold">
          <Player player={displayPlayer(player.userId)} avatarSize="small" cosmetics />
          <progress className="lb-reset-bar block h-2 w-full appearance-none overflow-hidden rounded-[99px] border-0 bg-surface-3 progress-stripes"
            aria-hidden="true" max={resetters[0].bankruptcyCount} value={player.bankruptcyCount} />
          <b className="text-right font-mono text-no">{`×${number.format(player.bankruptcyCount)}`}</b>
        </li>)}</ol>}
      {players.filter(({ userId }) => underLineIds.has(userId)).map(({ userId }) => <p key={userId}
        className="mt-3.5 flex items-start gap-2 rounded-[10px] bg-no-tint px-3 py-2.5 text-[13px] wrap-anywhere [&>.i]:mt-px [&>.i]:size-4 [&>.i]:text-no">
        <Flame /><span><b><Player player={displayPlayer(userId)} nameOnly cosmetics /></b> {under}</span></p>)}
      <p className="mt-3 text-[12px] text-text-3">Rank is based on equity.</p>
    </section>
  </aside>;
}
