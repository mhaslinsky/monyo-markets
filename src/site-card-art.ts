import { MARKET_ART_IDS } from "@monyo-markets/contract";
import type { MarketArt } from "@monyo-markets/contract";

const keywords = {
  record: ["dj", "vinyl", "records", "turntable", "song", "songs"],
  coffee: ["coffee", "espresso", "latte", "cappuccino"],
  snowflake: ["snow", "snowflake", "snowfall", "blizzard", "flurries"],
  trophy: ["trophy", "champion", "championship", "medal", "award"],
  pizza: ["pizza", "pizzas", "pepperoni"],
  calendar: ["calendar", "deadline", "schedule", "scheduled"],
  train: ["train", "trains", "rail", "subway", "amtrak"],
  "party-popper": ["confetti", "celebration", "fireworks"],
  microphone: ["microphone", "mic", "karaoke", "speech", "podcast"],
  gift: ["gift", "gifts", "presents", "giveaway"],
  football: ["football", "nfl", "touchdown", "quarterback"],
  basketball: ["basketball", "nba", "wnba", "hoops"],
  laptop: ["laptop", "laptops", "computer", "computers", "macbook"],
  plane: ["plane", "planes", "flight", "flights", "airport"],
  cake: ["cake", "cakes", "cupcake", "birthday"],
  dog: ["dog", "dogs", "puppy", "puppies"],
  rain: ["rain", "rainy", "shower", "showers", "thunderstorm"],
  sun: ["sunny", "sunshine", "sunrise", "sunset"],
  clock: ["clock", "hour", "minute", "timer"],
  dice: ["dice", "d6"],
  neutral: [],
} satisfies Record<MarketArt, string[]>;

export function pickMarketArt(question: string): MarketArt {
  const words = new Set(question.toLowerCase().match(/[\p{L}\p{N}\p{M}_]+/gu));
  for (const art of MARKET_ART_IDS) {
    if (keywords[art].some((term) => words.has(term))) return art;
  }
  return "neutral";
}
