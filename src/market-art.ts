export const MARKET_ART_IDS = [
  "record", "coffee", "snowflake", "trophy", "pizza", "calendar", "train", "party-popper",
  "microphone", "gift", "football", "basketball", "laptop", "plane", "cake", "dog", "rain",
  "sun", "clock", "dice", "neutral",
] as const;

export type MarketArt = typeof MARKET_ART_IDS[number];

const artIds = new Set<string>(MARKET_ART_IDS);

export function isMarketArt(value: unknown): value is MarketArt {
  return typeof value === "string" && artIds.has(value);
}
