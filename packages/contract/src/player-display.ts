import { canSeeCosmetics } from "./feature-flags.ts";
import { MARKET_BOT_PROFILE } from "./profiles.ts";
import type { SiteProfile } from "./profiles.ts";
import { isAdminId } from "./player-id.ts";
import { resolveFlair } from "./shop.ts";
import { canViewPlayerProfile, getEntry } from "./state.ts";
import type { State } from "./state.ts";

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

export type PlayerDisplay = ReturnType<typeof resolvePlayer> & { departed?: true; flair?: ReturnType<typeof resolveFlair> };
export type ResolvePlayer = (id: string) => PlayerDisplay;

export function playerDisplays(state: State, viewerId: string, { profiles, members }: {
  profiles: ReadonlyMap<string, SiteProfile>; members: ReadonlySet<string>;
}) {
  const showCosmetics = canSeeCosmetics(state, viewerId);
  const displayPlayer: ResolvePlayer = id => {
    const display = resolvePlayer(id, profiles, canViewPlayerProfile(id, state.players, members));
    if (!showCosmetics) return display;
    if (!members.has(id)) return display.avatar.image === MARKET_BOT_PROFILE.image ? display : { ...display, departed: true };
    const player = getEntry(state.players, id);
    if (!player || !display.profilePath) return display;
    const flair = resolveFlair(player);
    return flair.title || flair.nameColor || flair.frame ? { ...display, flair } : display;
  };
  return { displayPlayer, showCosmetics };
}

export function playerNameClass(flair: PlayerDisplay["flair"]) {
  return flair?.nameColor && `player-name-color ink-${flair.nameColor.color}`;
}

export function playerFrameClass(flair: PlayerDisplay["flair"]) {
  return flair?.frame && `player-frame frame-${flair.frame.frame}`;
}

export const playerLinkClass = "no-underline hover:underline";
export const playerWithAvatarClass = "inline-flex min-w-0 items-center gap-2 wrap-anywhere";
