export type PatchNote = { id: number; date: string; lines: string[] };

export const patchNotes: readonly [PatchNote, ...PatchNote[]] = [
  {
    id: 2026121201,
    date: "2026-12-12",
    lines: [
      "Markets now group into events. Open Events to see every bet on the holiday party or Q1 planning.",
      "Q1 2027 is the first league: from Jan 4 to Mar 31, players rank by profit on bets placed in the season.",
      "Turn on Phone notifications on your Me page to get a push when your market settles. On iPhone, add Monyo to your Home Screen first.",
      "If a market settles after the result was already known, bets placed after that moment are refunded.",
    ],
  },
  {
    id: 2026121108,
    date: "2026-12-11",
    lines: ["Turn on Result DMs on your Me page and Bonyo will DM you when a market you bet on settles."],
  },
  {
    id: 2026121107,
    date: "2026-12-11",
    lines: ["Click a market in the odds ticker to open it."],
  },
  {
    id: 2026121106,
    date: "2026-12-11",
    lines: ["Bonyo has a few new things to say after you buy."],
  },
  {
    id: 2026121105,
    date: "2026-12-11",
    lines: ["Every buy now has a 2% fee, at least 1 credit. Your quote shows the fee and total before you confirm."],
  },
  {
    id: 2026121104,
    date: "2026-12-11",
    lines: ["Parlays now open at their legs' combined odds, so hitting every leg pays long."],
  },
  {
    id: 2026121103,
    date: "2026-12-11",
    lines: ["Parlays stand out in the lobby with their own tag."],
  },
  {
    id: 2026121102,
    date: "2026-12-11",
    lines: ["Markets waiting for a result can show a short status note from their creator or a moderator."],
  },
  {
    id: 2026121101,
    date: "2026-12-11",
    lines: ["Parlay leg dropdowns keep the outcomes you pick."],
  },
  {
    id: 2026121012,
    date: "2026-12-10",
    lines: ["Build a parlay: pick 2 to 4 markets and the outcome each needs. It pays YES only if every leg hits."],
  },
  {
    id: 2026121011,
    date: "2026-12-10",
    lines: ["The FAQ lists the house rules, and Bonyo knows them."],
  },
  {
    id: 2026121010,
    date: "2026-12-10",
    lines: ["There's no limit on a single buy anymore."],
  },
  {
    id: 2026121009,
    date: "2026-12-10",
    lines: ["The FAQ page has a What's New tab with every patch note."],
  },
  {
    id: 2026121008,
    date: "2026-12-10",
    lines: ["The content check lets light party jokes through and reads conditional markets with the market they depend on."],
  },
  {
    id: 2026121007,
    date: "2026-12-10",
    lines: ["Markets can't bet on other markets' odds."],
  },
  {
    id: 2026121006,
    date: "2026-12-10",
    lines: ["Create a conditional market: it only counts if another market resolves the way you pick."],
  },
  {
    id: 2026121005,
    date: "2026-12-10",
    lines: ["Bankruptcy Court only lists players whose equity is under 50."],
  },
  {
    id: 2026121004,
    date: "2026-12-10",
    lines: ["Browser tabs show the gold Monyo coin."],
  },
  {
    id: 2026121003,
    date: "2026-12-10",
    lines: ["Bonyo naps a lot less."],
  },
  {
    id: 2026121002,
    date: "2026-12-10",
    lines: ["Player names link to their profile everywhere."],
  },
  {
    id: 2026121001,
    date: "2026-12-10",
    lines: ["Teaming up to hand another player credits isn't allowed. Moderators reverse it."],
  },
  {
    id: 2026120903,
    date: "2026-12-09",
    lines: ["Creators get a reminder to block anyone who can change the result."],
  },
  {
    id: 2026120902,
    date: "2026-12-09",
    lines: [
      "If you bet on your own market, a moderator closes and decides it.",
      "New markets are deeper, and one buy is capped at a quarter of the market's depth, at least 100 credits.",
      "The leaderboard counts open bets at what you paid until they settle.",
      "Admins and moderators get a Slack DM when a player goes bankrupt.",
      "Admins and moderators can undo trades in a time window.",
      "Moderators can open the console to review markets and teaming flags.",
    ],
  },
  {
    id: 20261209,
    date: "2026-12-09",
    lines: [
      "Weekly credits: up to 100, until you have 2,000.",
      "Slack market posts link to the market on the site.",
      "Signing in takes you back to the page you opened.",
      "Trade fields align. The info icon sits by the timer.",
      "The daily market retries if its first try is rejected.",
      "On desktop, lobby promos fill their space and the FAQ lines up.",
    ],
  },
];
