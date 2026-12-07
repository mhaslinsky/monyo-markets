import type { LobbyMarket, SiteTheme } from "@monyo-markets/contract";
import type { ReactNode } from "react";
import { LoadingWallet, OddsTicker, SiteShell } from "../site-chrome.tsx";

export function LeaderboardShell({ theme, entries, balance = <LoadingWallet />, children }: {
  theme?: SiteTheme; entries?: LobbyMarket[]; balance?: ReactNode; children: ReactNode;
}) {
  const openCount = entries?.filter(({ status }) => status !== "locked").length ?? 0;
  return <SiteShell page="p-markets p-leaderboard" id="leaderboard-shell" theme={theme} current="leaderboard" openCount={openCount}
    wallet={balance} ticker={<OddsTicker entries={entries} />}>{children}</SiteShell>;
}
