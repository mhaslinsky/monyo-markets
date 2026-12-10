import { leaderboardStandings } from "@monyo-markets/contract/leaderboard";
import { Suspense } from "react";
import { Court, LeaderboardHeading, Rankings } from "./standings.tsx";
import { readSitePage } from "../../../site-page-request.ts";
import { RefreshOnShow } from "../../refresh-on-show.tsx";
import { ShellData } from "../../site-frame.tsx";
import { PageMain } from "../page-main.tsx";

export const metadata = { title: "Leaderboard · Monyo Markets" };

async function LeaderboardContent() {
  const { state, access, display, displayPlayer, missing } = await readSitePage();
  if (missing) throw new Error("Missing leaderboard snapshot checked by proxy");
  if (!access) return <ShellData display={display} />;
  const { userId: viewer } = access;
  const logError = (id: string, error: unknown) => console.error("Leaderboard render failed", id, error);
  const { players, rows, unranked } = leaderboardStandings(state, logError);
  return <><ShellData display={display} />
    <LeaderboardHeading count={players.size} unranked={unranked} />
    <div className="grid gap-[18px] wide:grid-cols-[minmax(0,1fr)_372px] wide:items-start wide:gap-6">
      <Rankings rows={rows} viewer={viewer} displayPlayer={displayPlayer} unranked={unranked} />
      <Court players={[...players.values()]} rows={rows} displayPlayer={displayPlayer} />
    </div>
  </>;
}

export default function LeaderboardPage() {
  return <PageMain id="leaderboard-shell">
    <RefreshOnShow />
    <Suspense fallback={<><LeaderboardHeading /><p className="sub">Loading standings…</p></>}>
      <LeaderboardContent />
    </Suspense>
  </PageMain>;
}
