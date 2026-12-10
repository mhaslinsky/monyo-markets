import type { LobbyMarket, SiteTheme } from "@monyo-markets/contract";

export type AvatarDisplay = { image?: string | null; initials: string; classes: string; alt?: string };
export type TickerDisplay = {
  items: { id: string; question: string; status: LobbyMarket["status"]; prices: { color: string; text: string }[] }[];
  repeatCount: number;
};
export type ShellDisplay = {
  stamp: { epoch: number; sequence: number };
  wallet?: { balance: string; avatar: AvatarDisplay };
  ticker?: TickerDisplay;
  openCount?: number;
  theme?: Pick<SiteTheme, "name" | "decoration">;
  viewerId?: string;
  consoleLabel?: "Admin" | "Moderator";
  bonyoChat?: boolean;
  filledBuyPath?: string;
};

export function newestShell(current: ShellDisplay, incoming: ShellDisplay) {
  return incoming.stamp.epoch > current.stamp.epoch ||
    (incoming.stamp.epoch === current.stamp.epoch && incoming.stamp.sequence > current.stamp.sequence)
    ? incoming : current;
}
