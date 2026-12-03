import type { types } from "@slack/bolt";
import type { JobDeclaration, MarketView, Quote } from "./engine.ts";
import { priceBasisPoints } from "./pricing.ts";

export const creditsLine = "Play credits. Can never be redeemed (maybe).";
const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short",
});

export function escapeSlack(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

const plain = (text: string) => ({ type: "plain_text" as const, text });
const percent = (basisPoints: number) => `${basisPoints / 100}%`;

function button(text: string, action_id: string, value: string): types.Button {
  return { type: "button", text: plain(text), action_id, value };
}

function input(block_id: string, label: string, element: types.InputBlock["element"]): types.InputBlock {
  return { type: "input", block_id, label: plain(label), element };
}

function excludedPlayersInput(excludedIds: string[] = []): types.InputBlock {
  return {
    ...input("excluded", "Who can't bet", {
      type: "multi_users_select", action_id: "value",
      ...(excludedIds.length ? { initial_users: excludedIds } : {}),
    }),
    optional: true,
    hint: plain("People who could sway the result"),
  };
}

function textInput(max_length: number, multiline = false): types.PlainTextInput {
  return { type: "plain_text_input", action_id: "value", max_length, multiline };
}

function select(options: Record<string, string>): types.StaticSelect {
  return {
    type: "static_select", action_id: "value",
    options: Object.entries(options).map(([value, text]) => ({ value, text: plain(text) })),
  };
}

function modal(callback_id: string, title: string, submit: string, blocks: types.KnownBlock[]): types.ModalView {
  return { type: "modal", callback_id, title: plain(title), submit: plain(submit), close: plain("Cancel"), blocks };
}

const jobs: Record<JobDeclaration, string> = {
  "not-about-a-job": "Not about a job",
  "about-my-own-job": "About my own job",
  "about-someone-elses-job": "About someone else's job",
};

export function createModal(channel: string): types.ModalView {
  return {
    ...modal("market_create", "Create market", "Create", [
      input("question", "Question", textInput(250)),
      input("criteria", "Resolution criteria", textInput(500, true)),
      input("close", "Close time", { type: "datetimepicker", action_id: "value" }),
      input("job", "Is this about a job?", select(jobs)),
      excludedPlayersInput(),
    ]),
    private_metadata: channel,
  };
}

export function excludeModal(market: MarketView): types.ModalView {
  return {
    ...modal("market_exclude", "Who can't bet", "Save", [excludedPlayersInput(market.excludedIds)]),
    private_metadata: market.id,
  };
}

export function tradeModal(trade: "buy" | "sell", marketId: string, channel: string): types.ModalView {
  return {
    ...modal("market_trade", trade === "buy" ? "Buy shares" : "Sell shares", "Get quote", [
      input("side", "Side", select({ YES: "YES", NO: "NO" })),
      input("amount", trade === "buy" ? "Credits to spend" : "Shares to sell", textInput(16)),
    ]),
    private_metadata: JSON.stringify({ trade, marketId, channel }),
  };
}

export function marketPost(market: MarketView) {
  const sectionLimit = 3000;
  const boundedText = (text: string, limit: number) =>
    escapeSlack(text).slice(0, limit).replace(/&[^;]*$|[\uD800-\uDBFF]$/g, "");
  const status = market.settlement?.status === "resolved"
    ? `Resolved: ${market.settlement.winner}` : market.status === "voided" ? "Voided" : market.status;
  const details = market.status === "voided" ? "\nVoided"
    : `\nCreated by <@${market.creatorId}> · ${status}\nYES ${percent(market.priceBasisPoints.YES)} · Closes ${eastern.format(Date.parse(market.closeAt))} ET`;
  const sections = [boundedText(market.question, sectionLimit - details.length) + details];
  if (market.status !== "voided") sections.push(boundedText(market.criteria, sectionLimit));
  const blocks: types.KnownBlock[] = sections.map((section) =>
    ({ type: "section", text: { type: "mrkdwn", text: section, verbatim: true } }));
  if (market.excludedIds.length) {
    const exclusions = `Can't bet: ${market.excludedIds.map((id) => `<@${escapeSlack(id)}>`).join(", ")}`;
    blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: exclusions, verbatim: true }] });
    sections.push(exclusions);
  }
  const elements = market.status === "open"
    ? [button("Buy", "market_buy", market.id), button("Sell", "market_sell", market.id)]
    : [];
  if (!market.settlement) {
    elements.push(button("Report", "market_report", market.id), button("Who can't bet", "market_exclude", market.id));
  }
  if (elements.length) blocks.push({ type: "actions", elements });
  return { text: sections.join("\n"), blocks, unfurl_links: false, unfurl_media: false };
}

export function quoteMessage(market: MarketView, quote: Quote, moved = false) {
  const other = quote.side === "YES" ? "NO" : "YES";
  const gap = market.outstanding[quote.side] - market.outstanding[other];
  const after = priceBasisPoints(gap + (quote.trade === "buy" ? quote.shares : -quote.shares), market.liquidity);
  const text = `${moved ? "Quote refreshed. " : ""}${quote.shares} ${quote.side} shares · ${quote.credits} credits · ${percent(market.priceBasisPoints[quote.side])} → ${percent(after)}`;
  const blocks: types.KnownBlock[] = [
    { type: "section", text: plain(text) },
    { type: "actions", elements: [button("Confirm", "market_confirm", quote.id)] },
  ];
  return { text, blocks };
}

export function marketList(
  markets: MarketView[], actorId: string, admin: boolean, page: number,
): { text: string; blocks?: types.KnownBlock[] } {
  const pageSize = 15;
  const first = page * pageSize;
  if (first >= markets.length) return { text: "No markets." };
  const blocks: types.KnownBlock[] = [];
  for (const market of markets.slice(first, first + pageSize)) {
    blocks.push(...marketPost(market).blocks.filter((block) => block.type === "section"));
    const controls: types.Button[] = [];
    const canManageMarket = market.creatorId === actorId || admin;
    if (market.status === "open" && market.creatorId === actorId) {
      controls.push(button("Close", "market_close", market.id));
    }
    if (market.status === "closed" && canManageMarket) {
      controls.push(button("Resolve YES", "market_resolve_yes", market.id));
      controls.push(button("Resolve NO", "market_resolve_no", market.id));
    }
    if (!market.settlement && canManageMarket) {
      controls.push(button("Who can't bet", "market_exclude", market.id));
    }
    if (admin && market.status !== "voided") controls.push(button("Void", "market_void", market.id));
    if (controls.length) blocks.push({ type: "actions", elements: controls });
  }
  const navigation = [];
  if (page > 0) navigation.push(button("Previous", "market_page_prev", String(page - 1)));
  if (first + pageSize < markets.length) navigation.push(button("Next", "market_page_next", String(page + 1)));
  if (navigation.length) blocks.push({ type: "actions", elements: navigation });
  return { text: "Markets", blocks };
}
