import type { GlossaryTerm } from "./profile-content.ts";

type AnswerSpan = string | { bold: string };

export const faq = {
  credits: {
    title: "Is any of this money?",
    answer: ["No. Credits are play money for this game only. Everyone gets ", { bold: "+100 a week" }, "."],
  },
  shares: {
    title: "What am I buying?",
    answer: ["Shares in one answer. A share pays ", { bold: "1 credit" }, " if its answer wins and ", { bold: "0" }, " if it loses."],
  },
  price: {
    title: "What does 53% mean?",
    answer: ["It’s the price of one share and the crowd’s best guess. A 53% YES share costs about ", { bold: "0.53 credits" }, "."],
  },
  payout: {
    title: "How much can I win?",
    answer: ["“Pays 1.89x” means about ", { bold: "1.89 credits back per credit spent" }, " at today’s price if you win. Your quote shows exactly how many shares you’ll get."],
  },
  spread: {
    title: "Can I sell early?",
    answer: ["Yes, any time before the close; the house always quotes a price. Buys round up and sells round down, so selling straight back costs ", { bold: "about 1 credit" }, "."],
  },
  closes: {
    title: "When does betting stop?",
    answer: ["At the market’s close time. After that, no trades. It waits for a result."],
  },
  settled: {
    title: "Who decides the result?",
    answer: ["The creator or an admin picks the winner, and winning shares pay out. Only an admin can void a market, which cancels it and undoes every trade."],
  },
  bankruptcy: {
    title: "What if I go broke?",
    answer: ["You can ", { bold: "reset to 500" }, " once a month if you have under 50 credits and hold no shares in markets still waiting for a result. It adds a skull on the leaderboard."],
  },
} satisfies Record<GlossaryTerm, { title: string; answer: AnswerSpan[] }>;
