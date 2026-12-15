import type { EventDirectory, LobbyMarket, PlayerDisplay, SiteTheme } from "@monyo-markets/contract";

export type TickerDisplay = {
  items: { id: string; question: string; status: LobbyMarket["status"]; prices: { color: string; text: string }[] }[];
  repeatCount: number;
};
export type ShellDisplay = {
  stamp: { epoch: number; sequence: number };
  wallet?: { balance: string; player: PlayerDisplay };
  ticker?: TickerDisplay;
  openCount?: number;
  events?: EventDirectory;
  canCreateEvent?: boolean;
  theme?: Pick<SiteTheme, "name" | "decoration">;
  viewerId?: string;
  consoleLabel?: "Admin" | "Moderator";
  showShop?: boolean;
  bonyoChat?: boolean;
  filledBuyPath?: string;
};

export function newestShell(current: ShellDisplay, incoming: ShellDisplay) {
  return incoming.stamp.epoch > current.stamp.epoch ||
    (incoming.stamp.epoch === current.stamp.epoch && incoming.stamp.sequence > current.stamp.sequence)
    ? incoming : current;
}
