import { MARKET_BOT_PROFILE } from "./profiles.ts";
import type { SiteProfile } from "./profiles.ts";
import { isAdminId } from "./player-id.ts";
import type { resolveFlair } from "./shop.ts";

export const adminPlayerPath = (playerId: string) => `/admin/players/${encodeURIComponent(playerId)}`;

function avatarDetails(id: string, name: string, image: SiteProfile["image"] | undefined) {
  const words = name.trim().split(/\s+/);
  const initials = (words.length > 1 ? words.slice(0, 2).map(word => Array.from(word)[0]).join("")
    : Array.from(words[0]).slice(0, 2).join("")).toUpperCase();
  const color = Array.from(id).reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 10, 0);
  return { image, initials, classes: `av choice-${color + 1}`, alt: image === MARKET_BOT_PROFILE.image ? MARKET_BOT_PROFILE.name : "" };
}

export function resolvePlayer(id: string, profiles: ReadonlyMap<string, SiteProfile>, canViewProfile: boolean) {
  const profile = profiles.get(id);
  const name = profile?.name ?? "Unknown player";
  return {
    id, name, firstName: profile ? name.trim().split(/\s+/)[0] : name,
    avatar: avatarDetails(id, name, profile?.image),
    profilePath: canViewProfile && isAdminId(id) && profile?.image !== MARKET_BOT_PROFILE.image ? `/players/${id}` : null,
  };
}

export type PlayerDisplay = ReturnType<typeof resolvePlayer> & { flair?: ReturnType<typeof resolveFlair> };
export type ResolvePlayer = (id: string) => PlayerDisplay;

export function playerNameClass(flair: PlayerDisplay["flair"]) {
  return flair?.nameColor && `player-name-color ink-${flair.nameColor.color}`;
}

export function playerFrameClass(flair: PlayerDisplay["flair"]) {
  return flair?.frame && `player-frame frame-${flair.frame.frame}`;
}

export const playerLinkClass = "no-underline hover:underline";
export const playerWithAvatarClass = "inline-flex min-w-0 items-center gap-2 wrap-anywhere";
