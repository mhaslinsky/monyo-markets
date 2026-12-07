import type { LobbyMarket, SiteTheme } from "@monyo-markets/contract";
import type { ReactNode } from "react";
import { LoadingWallet, OddsTicker, SiteShell } from "../../site-chrome.tsx";

export function Flame() {
  return <svg className="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12.6 2.2c.5 3 2.4 4.4 3.9 6.2 1.4 1.7 2.3 3.9 2.3 6.5a6.8 6.8 0 0 1-13.6 0c0-2.9 1.5-4.9 3-6.2.1 1.8.8 3 2.1 3.7-.4-3.6.5-6.7 2.3-9.2z" />
  </svg>;
}

const layout = "grid gap-3.5 wrap-anywhere wide:grid-cols-[minmax(0,1fr)_minmax(300px,380px)] wide:items-start wide:gap-x-6";

export function MarketShell({ theme, entries, balance, children }: {
  theme?: SiteTheme; entries?: LobbyMarket[]; balance?: ReactNode; children: ReactNode;
}) {
  const openCount = entries?.filter(({ status }) => status !== "locked").length ?? 0;
  return <SiteShell page="p-markets p-market" id="market-shell" theme={theme} current="markets" openCount={openCount}
    wallet={balance ?? <LoadingWallet />} ticker={<OddsTicker entries={entries} soonIcon={<Flame />} />} main={layout}>
    {children}
  </SiteShell>;
}
