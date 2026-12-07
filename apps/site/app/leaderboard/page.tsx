import { activeTheme, getEntry, lobbyMarkets } from "@monyo-markets/contract";
import { leaderboardStandings } from "@monyo-markets/contract/leaderboard";
import { headers } from "next/headers";
import { connection } from "next/server.js";
import { cache, Suspense } from "react";
import { protectedSession } from "../../auth.ts";
import { currentSiteRequest } from "../../instrumentation-node.ts";
import { avatar } from "../lobby-cards.tsx";
import { LoadingWallet, Wallet } from "../site-chrome.tsx";
import { LeaderboardShell } from "./shell.tsx";
import { Court, LeaderboardHeading, Rankings } from "./standings.tsx";

export const metadata = { title: "Leaderboard · Monyo Markets" };
const signOut = <form className="sign-out" method="post" action="/auth/logout"><button>Sign out</button></form>;

const readLeaderboard = cache(async () => {
  const access = protectedSession(await headers());
  if (access.refusal) return null;
  await connection();
  const state = currentSiteRequest()?.leaderboard;
  if (!state) throw new Error("Missing leaderboard snapshot checked by proxy");
  return { state, now: Date.now(), viewer: access.userId, profiles: access.directory.profiles };
});

async function Balance() {
  const view = await readLeaderboard();
  if (!view) return null;
  const { state, viewer, profiles } = view;
  const balance = getEntry(state.players, viewer)?.balance ?? 1000;
  return <Wallet balance={balance} avatar={avatar(viewer, profiles, true)} />;
}

async function LeaderboardContent() {
  const view = await readLeaderboard();
  if (!view) return null;
  const { state, now, viewer, profiles } = view;
  const logError = (id: string, error: unknown) => console.error("Leaderboard render failed", id, error);
  const { players, rows, unranked } = leaderboardStandings(state, profiles, logError);
  let entries: ReturnType<typeof lobbyMarkets> = [];
  try {
    entries = lobbyMarkets(state, now);
  } catch (error) {
    logError("odds ticker", error);
  }
  return <LeaderboardShell theme={activeTheme(now, state.themeOverride)} entries={entries}
    balance={<Suspense fallback={<LoadingWallet />}><Balance /></Suspense>}>
    <LeaderboardHeading count={players.size} unranked={unranked} />
    <div className="lb-layout">
      <Rankings rows={rows} viewer={viewer} profiles={profiles} unranked={unranked} />
      <Court players={[...players.values()]} profiles={profiles} />
    </div>
    {signOut}
  </LeaderboardShell>;
}

export default function LeaderboardPage() {
  return <Suspense fallback={<LeaderboardShell>
    <LeaderboardHeading /><p className="sub">Loading standings…</p>{signOut}
  </LeaderboardShell>}>
    <LeaderboardContent />
  </Suspense>;
}
