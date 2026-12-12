import { canSeeCosmetics } from "./feature-flags.ts";
import { resolvePlayer } from "./player-display.ts";
import type { ResolvePlayer } from "./player-display.ts";
import type { SiteProfile } from "./profiles.ts";
import { resolveFlair } from "./shop.ts";
import { canViewPlayerProfile, getEntry } from "./state.ts";
import type { State } from "./state.ts";

export function playerDisplays(state: State, viewerId: string, { profiles, members }: {
  profiles: ReadonlyMap<string, SiteProfile>; members: ReadonlySet<string>;
}) {
  const showCosmetics = canSeeCosmetics(state, viewerId);
  const displayPlayer: ResolvePlayer = id => {
    const display = resolvePlayer(id, profiles, canViewPlayerProfile(id, state.players, members));
    if (!showCosmetics || !members.has(id) || !display.profilePath) return display;
    const player = getEntry(state.players, id);
    if (!player) return display;
    const flair = resolveFlair(player);
    return flair.title || flair.nameColor || flair.frame ? { ...display, flair } : display;
  };
  return { displayPlayer, showCosmetics };
}
