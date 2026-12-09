export type PatchNote = { id: number; date: string; lines: string[] };

export const patchNotes: readonly [PatchNote, ...PatchNote[]] = [
  {
    id: 2026120902,
    date: "2026-12-09",
    lines: ["If you bet on your own market, a moderator closes and decides it."],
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
      "New markets are deeper, and one bet is capped at a quarter of the market's depth.",
      "On desktop, lobby promos fill their space and the FAQ lines up.",
      "The leaderboard counts open bets at what you paid until they settle.",
      "Admins and moderators get a Slack DM when a player goes bankrupt.",
    ],
  },
];
