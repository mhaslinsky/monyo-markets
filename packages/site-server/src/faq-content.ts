import { DEFAULT_ALLOWANCE_AMOUNT, DEFAULT_ALLOWANCE_CEILING, DEFAULT_BUY_FEE_BASIS_POINTS, DEFAULT_SCORE_DAYS, parlayCriteria } from "@monyo-markets/contract";
import type { GlossaryTerm } from "./profile-content.ts";

type AnswerSpan = string | { bold: string };

const weeklyDrop = ["Get up to ", { bold: `${DEFAULT_ALLOWANCE_AMOUNT} a week` },
  `, until you have ${DEFAULT_ALLOWANCE_CEILING.toLocaleString("en-US")}.`];
const buyFeePercent = DEFAULT_BUY_FEE_BASIS_POINTS / 100;

export const faq = {
  credits: {
    title: "Is any of this money?",
    answer: ["No. Credits are play money for this game only. ", ...weeklyDrop],
  },
  "weekly-drop": {
    title: "How does the weekly drop work?",
    answer: weeklyDrop,
  },
  shares: {
    title: "What am I buying?",
    answer: ["Shares in one answer. A share pays ", { bold: "1 credit" }, " if its answer wins and ", { bold: "0" }, " if it loses."],
  },
  price: {
    title: "What does 53% mean?",
    answer: ["It’s the price of one share and the crowd’s best guess. A 53% YES share costs about ", { bold: "0.53 credits" }, "."],
  },
  "house-rules": {
    title: "House rules",
    answer: [
      `Don't bet on a market you can change the result of. Creators list those people as "can't bet".`,
      "If someone in the game changes the result anyway, moderators decide the market as if they hadn't. At the Dec 10 All Hands, the first question came from a player, so it didn't count.",
      "No betting on confidential company information: things you know from work that aren't public. Public chatter and your own read are fine.",
      "Teaming up to hand another player credits isn't allowed. Moderators reverse it.",
      "Markets can't bet on other markets' odds. Anyone can move another market's price for a few credits and sell straight back.",
      ...(buyFeePercent > 0 ? [
        `Buys add a ${buyFeePercent}% fee, rounded up to a minimum of 1 credit. Sells have no fee. Results are after fees.`,
      ] : []),
    ],
  },
  payout: {
    title: "How much can I win?",
    answer: ["“Pays 1.89x” means about ", { bold: buyFeePercent > 0 ? "1.89 credits back per credit for shares" : "1.89 credits back per credit spent" },
      " at today’s price if you win. Your quote shows exactly how many shares you’ll get.",
      ...(buyFeePercent > 0 ? [" The fee is extra."] : [])],
  },
  spread: {
    title: "Can I sell early?",
    answer: ["Yes, any time before the close; the house always quotes a price. Buys round up and sells round down, so selling straight back costs ",
      { bold: "about 1 credit" }, buyFeePercent > 0 ? " plus the buy fee." : "."],
  },
  closes: {
    title: "When does betting stop?",
    answer: ["At the market’s close time. After that, no trades. It waits for a result."],
  },
  settled: {
    title: "Who decides the result?",
    answer: ["The creator, an admin, or a moderator picks the winner. Winning shares pay out. Admins and moderators can void a market and undo every trade.",
      buyFeePercent > 0 ? " Open bets count at their share cost until the market settles." : " Open bets count at what you paid until the market settles."],
  },
  parlay: {
    title: "What is a parlay?",
    answer: [`Pick 2 to 4 markets and the outcome each needs. ${parlayCriteria()} Reopening a leg can reverse a payout.`,
      " A parlay opens at its legs' combined odds. Buys and sells move the price, and each winning share pays ", { bold: "1 credit" }, "."],
  },
  events: {
    title: "What are events?",
    answer: ["A page of markets about one thing, like the holiday party or Q1 planning. Find them under Events."],
  },
  league: {
    title: "What is a league?",
    answer: ["A season, like Q1 2027. You're ranked on credits won or lost on bets placed during it. A market must settle within ",
      { bold: `${DEFAULT_SCORE_DAYS} days` }, " of the season's end to count. The top three get a profile trophy."],
  },
  bankruptcy: {
    title: "What if I go broke?",
    answer: ["You can ", { bold: "reset to 500" }, " once a month if you have under 50 credits and hold no shares in markets still waiting for a result. It adds a skull on the leaderboard."],
  },
} satisfies Record<GlossaryTerm | "weekly-drop" | "house-rules" | "parlay" | "events" | "league", { title: string; answer: AnswerSpan[] }>;
