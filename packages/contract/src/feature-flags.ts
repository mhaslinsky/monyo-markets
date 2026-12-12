import type { State } from "./state.ts";

const featureFlagNames = ["cosmetics"] as const;
export type FeatureFlagName = typeof featureFlagNames[number];
export type FeatureFlagValue = "off" | "staff" | "everyone";
export type SetFeatureFlag = { kind: "setFeatureFlag"; flag: FeatureFlagName; value: FeatureFlagValue; reason: string };

export function isFeatureFlagName(value: unknown): value is FeatureFlagName {
  return featureFlagNames.some(name => name === value);
}

export function isFeatureFlagValue(value: unknown): value is FeatureFlagValue {
  return value === "off" || value === "staff" || value === "everyone";
}

export function canSeeCosmetics(state: Pick<State, "featureFlags" | "admins" | "moderators">, viewerId?: string | null): boolean {
  if (!viewerId) return false;
  const value = state.featureFlags?.cosmetics;
  return value === "everyone" || (value === "staff" &&
    (state.admins?.includes(viewerId) === true || state.moderators?.includes(viewerId) === true));
}
