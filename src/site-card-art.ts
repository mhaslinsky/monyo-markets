const keywords = {
  record: ["dj", "vinyl", "record", "records", "turntable", "song", "songs"],
  coffee: ["coffee", "espresso", "latte", "cappuccino"],
  snowflake: ["snow", "snowflake", "snowfall", "blizzard", "flurries"],
  trophy: ["trophy", "champion", "championship", "medal", "award"],
  pizza: ["pizza", "pizzas", "pepperoni"],
  calendar: ["calendar", "deadline", "schedule", "scheduled"],
  train: ["train", "trains", "rail", "subway", "amtrak"],
  "party-popper": ["party", "confetti", "celebration", "fireworks"],
  microphone: ["microphone", "mic", "karaoke", "speech", "podcast"],
  gift: ["gift", "gifts", "present", "presents", "giveaway"],
  football: ["football", "nfl", "touchdown", "quarterback"],
  basketball: ["basketball", "nba", "wnba", "hoops"],
  laptop: ["laptop", "laptops", "computer", "computers", "macbook"],
  plane: ["plane", "planes", "flight", "flights", "airport"],
  cake: ["cake", "cakes", "cupcake", "birthday"],
  dog: ["dog", "dogs", "puppy", "puppies"],
  rain: ["rain", "rainy", "shower", "showers", "thunderstorm"],
  sun: ["sun", "sunny", "sunshine", "sunrise", "sunset"],
  clock: ["clock", "hour", "hours", "minute", "minutes", "timer"],
  dice: ["dice", "die", "d6"],
  neutral: [],
} satisfies Record<string, string[]>;

export type MarketArt = keyof typeof keywords;

export function isMarketArt(value: unknown): value is MarketArt {
  return typeof value === "string" && Object.hasOwn(keywords, value);
}

export function pickMarketArt(question: string): MarketArt {
  const words = new Set(question.toLowerCase().match(/[\p{L}\p{N}\p{M}_]+/gu));
  for (const [art, terms] of Object.entries(keywords)) {
    if (isMarketArt(art) && terms.some((term) => words.has(term))) return art;
  }
  return "neutral";
}
