export const MARKET_BOT_PROFILE = { name: "Monyo Markets", image: "/bonyo-idle-still.webp" } as const;

export type SiteProfile = { name: string; image: string | null };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function photoUrl(image: string) {
  try {
    const url = new URL(image);
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      (url.hostname.endsWith(".slack-edge.com") || url.hostname === "secure.gravatar.com") ? url.href : null;
  } catch {
    return null;
  }
}

export function parseProfiles(profiles: unknown): ReadonlyMap<string, SiteProfile> {
  const parsed = new Map<string, SiteProfile>();
  if (!record(profiles)) return parsed;
  for (const [id, profile] of Object.entries(profiles)) {
    if (!record(profile) || typeof profile.name !== "string" || !profile.name.trim()) continue;
    const image = typeof profile.image === "string" ? photoUrl(profile.image) : null;
    parsed.set(id, { name: profile.name, image });
  }
  return parsed;
}
