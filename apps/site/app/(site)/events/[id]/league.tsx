import { number } from "@monyo-markets/contract";
import type { LeaguePage } from "@monyo-markets/contract";
import type { ResolvePlayer } from "@monyo-markets/contract/player-display";
import { signed } from "@monyo-markets/contract/results";
import { EventIcon } from "../../../event-links.tsx";
import { Player } from "../../player.tsx";

type Standing = LeaguePage["standings"][number];
const ordinal = new Intl.PluralRules("en-US", { type: "ordinal" });
const suffix = { one: "st", two: "nd", few: "rd", other: "th", many: "th", zero: "th" };
const progress = "block w-full appearance-none overflow-hidden rounded-xs border-0 bg-(--progress-track) [&::-webkit-progress-bar]:bg-(--progress-track) [&::-webkit-progress-value]:bg-(--progress-fill) [&::-moz-progress-bar]:bg-(--progress-fill)";

function netColor(net: bigint) {
  return net > 0n ? "text-yes" : net < 0n ? "text-no" : "text-text";
}

export function SeasonTrack({ season }: { season: LeaguePage["season"] }) {
  return <div className="league-season mt-[13px] flex h-[27px] w-[min(560px,100%)] gap-[3px] font-mono text-[9px]/none font-bold tracking-widest text-[#cfeee6] uppercase wide:text-[10px]" aria-hidden="true">
    {season.segments.map(({ value, active, months }, index) => <div key={index} className="min-w-0 flex-1">
      <progress max={1} value={value} className={`${progress} h-[9px] [--progress-track:#ffffff24] [--progress-fill:#7fe6cf] ${active ? "outline-[1.5px] outline-[#7fe6cf99]" : ""}`} />
      {months.length > 0 && <span className="mt-[5px] inline-block border-l border-white/27 pl-[5px] whitespace-nowrap">{months.join(" · ")}</span>}
    </div>)}
  </div>;
}

export function RankLink({ standing }: { standing: Standing }) {
  const { net, rank } = standing;
  return <a href="#standings" className="inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-md px-1 text-xs font-bold text-text-2 no-underline hover:bg-surface-2 wide:px-2">
    <span className="text-gold [&_svg]:size-3.5"><EventIcon league /></span>
    You're <b className="font-mono text-text">{number.format(rank)}{suffix[ordinal.select(rank)]}</b>
    <strong className={`hidden font-mono wide:inline ${netColor(net)}`}>{signed.format(net)}</strong>
  </a>;
}

export function LeagueStandings({ rows, viewer, displayPlayer }: { rows: Standing[]; viewer: string; displayPlayer: ResolvePlayer }) {
  return <section id="standings" aria-labelledby="league-standings-title" className="min-w-0">
    <h2 id="league-standings-title" className="mb-2 flex items-center gap-2 text-[22px] font-black tracking-tight uppercase italic">
      Standings{rows.length > 0 && <span className="rounded-full border border-line bg-surface-2 px-2 font-mono text-xs text-text-2">{rows.length}</span>}
    </h2>
    <div className="overflow-hidden rounded-[14px] border border-line bg-surface">
      {rows.length === 0 ? <p className="px-3.5 py-4 text-sm text-text-2">No settled bets yet.</p> : <>
        <div className="flex justify-between gap-2 border-b border-line bg-surface-2 px-3.5 py-2 text-[10px] font-extrabold tracking-[.12em] text-text-2 uppercase">
          <span>Player</span><span>Net credits</span>
        </div>
        <ol className="m-0 list-none divide-y divide-line p-0">
          {rows.map(({ userId, name, rank, net, settledBets, bar }) => {
            const self = userId === viewer;
            return <li key={userId} className={`grid min-h-[54px] grid-cols-[18px_minmax(0,1fr)_46px_minmax(44px,auto)] items-center gap-2 px-3 py-[7px] wide:grid-cols-[20px_minmax(0,1fr)_58px_minmax(50px,auto)] wide:gap-2.5 wide:px-3.5 wide:py-2 ${self ? "bg-[color-mix(in_srgb,var(--hype)_6%,var(--surface))] [box-shadow:inset_3px_0_var(--hype)]" : ""}`}>
              <b aria-label={`Rank ${rank}`} className={`text-center font-mono text-[15px] ${rank === 1 ? "text-gold" : "text-text-3"}`}>{rank}</b>
              <div className="flex min-w-0 items-center gap-2">
                <Player player={displayPlayer(userId)} avatarSize="small" avatarOnly />
                <div className="min-w-0">
                  <b className="block truncate text-sm" title={name}>{name}</b>
                  <small className="flex flex-wrap items-center gap-1 text-[11px] text-text-2">
                    {self && <span className="rounded-sm border border-current px-1 text-[9px] leading-tight font-extrabold text-hype uppercase">You</span>}
                    {number.format(settledBets)} settled {settledBets === 1 ? "bet" : "bets"}
                  </small>
                </div>
              </div>
              <span className="grid h-3.5 grid-cols-2 items-center bg-[linear-gradient(var(--line-2),var(--line-2))] bg-size-[1px_100%] bg-center bg-no-repeat" aria-hidden="true">
                {net !== 0n && <progress max={1} value={bar} className={`${progress} h-2 [--progress-track:transparent] ${net < 0n
                  ? "col-start-1 -scale-x-100 [--progress-fill:var(--no-fill)]" : "col-start-2 [--progress-fill:var(--yes-fill)]"}`} />}
              </span>
              <strong className={`text-right font-mono text-base tracking-tight wrap-anywhere ${netColor(net)}`}>{signed.format(net)}</strong>
            </li>;
          })}
        </ol>
        <p className="border-t border-line bg-surface-2 px-3.5 py-2 text-xs text-text-2">From this league's settled bets.</p>
      </>}
    </div>
  </section>;
}
