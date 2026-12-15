import { activeMarketDependents, AUDIT_REASON_LIMIT, canUseCreatorFallback, deleteMarketPrompt, getEntry, linkState, marketResolutionRefusal, moderatorDecisionNotice, tradeReceiptLines, tradeTotal } from "@monyo-markets/contract";
import type { DailyCandidate, EventRecord, State } from "@monyo-markets/contract";
import type { types, ViewOutput } from "@slack/bolt";
import type { OfferOutcome } from "../daily-market/index.ts";
import type { MarketView, Quote } from "../engine/index.ts";
import { choicePriceBasisPoints, priceBasisPoints } from "@monyo-markets/contract";
import { pricingShares } from "@monyo-markets/contract/pricing";

export const creditsLine = "Play credits. Can never be redeemed (maybe).";
export const noEventOption = "none";
const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short",
});

export function escapeSlack(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function playerMention(userId: string, title?: string): string {
  return `<@${userId}>${title ? ` (${escapeSlack(title)})` : ""}`;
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

export function createStatusModal(text: string): types.ModalView {
  return { type: "modal", title: plain("Create market"), close: plain("Close"), blocks: [{ type: "section", text: plain(text) }] };
}

function createEventSelect(events: readonly Pick<EventRecord, "id" | "name" | "kind">[], selected?: string): types.StaticSelect {
  const none = { text: plain("No event"), value: noEventOption };
  const options = events.toSorted((left, right) => left.name.localeCompare(right.name))
    .map(({ id, name }) => ({ text: plain(name), value: id }));
  const groups = Array.from({ length: Math.ceil(options.length / 100) }, (_, index) => ({
    label: plain("Events"), options: options.slice(index * 100, (index + 1) * 100),
  }));
  return {
    type: "static_select", action_id: "value",
    ...(groups.length ? { option_groups: [{ label: plain("General"), options: [none] }, ...groups] } : { options: [none] }),
    initial_option: groups.flatMap(group => group.options).find(option => option.value === selected) ?? none,
  };
}

export function createModal(channel: string, events: readonly Pick<EventRecord, "id" | "name" | "kind">[],
  values: ViewOutput["state"]["values"] = {}, refusal?: string): types.ModalView {
  const marketTypes = select({ binary: "YES/NO", choice: "Multiple choice" });
  const selectedType = values.marketKind?.value?.selected_option?.value;
  const initialType = marketTypes.options?.find(({ value }) => value === selectedType) ?? marketTypes.options?.[0];
  const question = values.question?.value?.value ?? undefined;
  const criteria = values.criteria?.value?.value ?? undefined;
  const choices = values.choices?.value?.value ?? undefined;
  const close = values.close?.value?.selected_date_time ?? undefined;
  const decide = values.decide?.value?.selected_date_time ?? undefined;
  const pledge = { text: plain("I won't bet on this market"), value: "yes" };
  const eligible = events.filter(event => event.kind === "event");
  return {
    ...modal("market_create", "Create market", "Create", [
      ...(refusal ? [{ type: "section" as const, text: plain(refusal) }] : []),
      ...(eligible.length ? [{ ...input("eventId", "Event", createEventSelect(eligible, values.eventId?.value?.selected_option?.value)), optional: true }] : []),
      input("question", "Question", { ...textInput(250), initial_value: question }),
      input("criteria", "Resolution criteria", { ...textInput(500, true), initial_value: criteria }),
      {
        ...input("close", "Betting closes", { type: "datetimepicker", action_id: "value", initial_date_time: close }),
        hint: plain("Close betting when the event happens, not after."),
      },
      input("decide", "Decided by", { type: "datetimepicker", action_id: "value", initial_date_time: decide }),
      input("marketKind", "Market type", { ...marketTypes, initial_option: initialType }),
      { ...input("choices", "Choices", { ...textInput(1000, true), initial_value: choices }), optional: true, hint: plain("One choice per line") },
      { ...input("creatorWontBet", "Creator pledge", {
        type: "checkboxes", action_id: "value", options: [pledge],
        ...(values.creatorWontBet?.value?.selected_options?.some(({ value }) => value === pledge.value) && { initial_options: [pledge] }),
      }), optional: true },
      excludedPlayersInput(values.excluded?.value?.selected_users),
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

function choiceSelect(choices: string[]): types.StaticSelect {
  return { type: "static_select", action_id: "value",
    options: choices.map((label) => ({ value: label, text: plain(label) })) };
}

export function tradeModal(trade: "buy" | "sell", market: MarketView, channel: string): types.ModalView {
  return {
    ...modal("market_trade", trade === "buy" ? "Buy shares" : "Sell shares", "Get quote", [
      input("side", market.choices ? "Choice" : "Side",
        market.choices ? choiceSelect(market.choices) : select({ YES: "YES", NO: "NO" })),
      input("amount", trade === "buy" ? "Credits for shares" : "Shares to sell", textInput(16)),
    ]),
    private_metadata: JSON.stringify({ trade, marketId: market.id, channel }),
  };
}

export function resolveModal(marketId: string, choices: string[]): types.ModalView {
  return { ...modal("market_resolve", "Resolve market", "Resolve", [
    input("winner", "Winning choice", choiceSelect(choices)),
  ]), private_metadata: marketId };
}

export function deleteModal(marketId: string): types.ModalView {
  return { ...modal("market_delete", "Delete market", "Delete", [
    { type: "section", text: plain(deleteMarketPrompt) },
    input("reason", "Reason", textInput(AUDIT_REASON_LIMIT)),
  ]), private_metadata: marketId };
}

type LinkedMarkets = Readonly<Record<string, Pick<MarketView, "question" | "settlement">>>;
type ReadTitle = (userId: string) => string | undefined;

export function marketPost(market: MarketView, siteOrigin?: string, creatorFallback = false,
  { linkedMarkets = {}, settleOnSite = false, readTitle: readPublicTitle }: {
    linkedMarkets?: LinkedMarkets; settleOnSite?: boolean; readTitle?: ReadTitle;
  } = {}) {
  if (market.deletedAt) return { text: "Market deleted.", blocks: [], unfurl_links: false, unfurl_media: false };
  const readTitle = market.post ? readPublicTitle : undefined;
  const sectionLimit = 3000;
  const boundedText = (text: string, limit: number) =>
    escapeSlack(text).slice(0, limit).replace(/&[^;]*$|[\uD800-\uDBFF]$/g, "");
  const voided = market.status === "voided";
  const status = market.settlement?.status === "resolved"
    ? `Resolved: ${escapeSlack(market.settlement.winner)}`
    : market.status;
  const prices = market.choices
    ? market.choices.map((label) => `${escapeSlack(label)} ${percent(market.priceBasisPoints[label])}`).join(" · ")
    : `YES ${percent(market.priceBasisPoints.YES)}`;
  const decidedBy = market.decideAt === undefined
    ? ""
    : ` · Decided by ${eastern.format(Date.parse(market.decideAt))} ET`;
  let details = voided
    ? (market.settlement?.status === "voided" && market.settlement.voidCause === "condition" ? "\nVoided · Condition not met" : "\nVoided")
    : `\nCreated by ${playerMention(market.creatorId, readTitle?.(market.creatorId))} · ${status}\n`
      + `${prices} · Betting closes ${eastern.format(Date.parse(market.closeAt))} ET${decidedBy}`;
  if (market.legs) details += "\nSettles from its legs";
  else if (!market.settlement && market.creatorHasBet && !creatorFallback) details += `\n${moderatorDecisionNotice}`;
  const linkedQuestion = (marketId: string) => {
    const question = getEntry(linkedMarkets, marketId)?.question;
    if (!question) return "Linked market unavailable";
    const title = boundedText(question.replace(/[|\r\n]/g, " "), 160);
    return siteOrigin ? `<${siteOrigin}/markets/${encodeURIComponent(marketId)}|${title}>` : title;
  };
  if (market.condition) {
    const { marketId, outcome } = market.condition;
    details += `\nOnly if: ${linkedQuestion(marketId)} resolves ${escapeSlack(outcome)}`;
  }
  for (const leg of market.legs ?? []) {
    details += `\n${linkedQuestion(leg.marketId)} · Needs ${escapeSlack(leg.outcome)} · ${linkState(leg, linkedMarkets)}`;
  }
  if (!voided && siteOrigin) {
    const label = settleOnSite ? "Settle on the site" : "Open on the site";
    const link = ` · <${siteOrigin}/markets/${encodeURIComponent(market.id)}|${label}>`;
    if (details.length + link.length <= sectionLimit) details += link;
  }
  const sections = [boundedText(market.question, sectionLimit - details.length) + details];
  if (!voided) sections.push(boundedText(market.criteria, sectionLimit));
  const blocks: types.KnownBlock[] = sections.map((section) =>
    ({ type: "section", text: { type: "mrkdwn", text: section, verbatim: true } }));
  if (!voided && market.excludedIds.length) {
    const exclusions = `Can't bet: ${market.excludedIds.map(id => playerMention(escapeSlack(id), readTitle?.(id))).join(", ")}`;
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
  const change = quote.trade === "buy" ? quote.shares : -quote.shares;
  const other = quote.side === "YES" ? "NO" : "YES";
  const shares: MarketView["outstanding"] = market.choices ? market.outstanding : pricingShares(market);
  const after = market.choices
    ? choicePriceBasisPoints({ ...market.outstanding, [quote.side]: market.outstanding[quote.side] + change },
      market.choices, market.liquidity)[quote.side]
    : priceBasisPoints(shares[quote.side] - shares[other] + change, market.liquidity);
  const gross = `${moved ? "Quote refreshed. " : ""}${quote.shares} ${quote.side} shares · ${tradeTotal(quote)} credits · ${percent(market.priceBasisPoints[quote.side])} → ${percent(after)}`;
  const text = [gross, ...tradeReceiptLines(quote)].join("\n");
  const blocks: types.KnownBlock[] = [
    { type: "section", text: plain(text) },
    { type: "actions", elements: [button("Confirm", "market_confirm", quote.id)] },
  ];
  return { text: escapeSlack(text), blocks };
}

export function marketList(
  markets: MarketView[], actorId: string, admin: boolean, page: number, moderator = false, siteOrigin?: string, roles: Pick<State, "admins" | "moderators"> = {},
): { text: string; blocks?: types.KnownBlock[] } {
  const pageSize = 15;
  const first = page * pageSize;
  if (first >= markets.length) return { text: "No markets." };
  const marketsById = Object.fromEntries(markets.map(market => [market.id, market]));
  const blocks: types.KnownBlock[] = [];
  for (const market of markets.slice(first, first + pageSize)) {
    const fallback = canUseCreatorFallback(roles, market.creatorId);
    const controls: types.Button[] = [];
    const canManageMarket = market.creatorId === actorId || admin;
    const conflictedCreator = market.creatorId === actorId && market.creatorHasBet && !fallback;
    const canResolve = !conflictedCreator && (canManageMarket || moderator)
      && !marketResolutionRefusal(market, market.status, marketsById);
    const canVoid = (admin || moderator) && !conflictedCreator && market.status !== "voided";
    const settleOnSite = Boolean(siteOrigin) && (canResolve || canVoid)
      && activeMarketDependents(markets, market.id).length > 0;
    blocks.push(...marketPost(market, siteOrigin, fallback, { linkedMarkets: marketsById, settleOnSite }).blocks
      .filter(block => block.type === "section"));
    if (siteOrigin && (admin || moderator) && !conflictedCreator && market.status === "open"
      && !marketResolutionRefusal(market, "closed", marketsById)) {
      controls.push({ ...button("Settle now on the site", "market_settle_now_site", market.id),
        url: `${siteOrigin}/markets/${encodeURIComponent(market.id)}?manage=1#manage-market` });
    }
    if (market.status === "open" && market.creatorId === actorId && !conflictedCreator) {
      controls.push(button("Close", "market_close", market.id));
    }
    if (canResolve && !settleOnSite) {
      if (market.choices) controls.push(button("Resolve", "market_resolve_choice", market.id));
      else {
        controls.push(button("Resolve YES", "market_resolve_yes", market.id));
        controls.push(button("Resolve NO", "market_resolve_no", market.id));
      }
    }
    if (!market.settlement && (canManageMarket || moderator)) {
      controls.push(button("Who can't bet", "market_exclude", market.id));
    }
    if (canVoid && !settleOnSite) {
      controls.push(button("Void", "market_void", market.id));
    }
    if (admin) controls.push(button("Delete", "market_delete", market.id));
    if (controls.length) blocks.push({ type: "actions", elements: controls });
  }
  const navigation = [];
  if (page > 0) navigation.push(button("Previous", "market_page_prev", String(page - 1)));
  if (first + pageSize < markets.length) navigation.push(button("Next", "market_page_next", String(page + 1)));
  if (navigation.length) blocks.push({ type: "actions", elements: navigation });
  return { text: "Markets", blocks };
}

const shortDate = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });

function catalystLine({ details }: DailyCandidate): string {
  if (!details) return "";
  const prior = details.estimatedPrior ? ` · ${Math.round(details.estimatedPrior.yes * 100)}% yes` : "";
  return `\nCatalyst: ${escapeSlack(details.catalyst.event)}, ${shortDate.format(details.catalyst.date)}${prior}`;
}

export const dailyPickAction = /^daily_market_pick_[0-4]$/;

export function dailyPickMessage(date: string, candidates: readonly DailyCandidate[]): { text: string; blocks: types.KnownBlock[] } {
  return {
    text: "Pick today's market",
    blocks: [
      { type: "section", text: plain("Pick today's market") },
      ...candidates.map((candidate, index): types.SectionBlock => ({
        type: "section",
        text: { type: "mrkdwn", text: `*${escapeSlack(candidate.question)}*\nCloses ${eastern.format(candidate.closeAt)} ET${catalystLine(candidate)}` },
        accessory: button("Post", `daily_market_pick_${index}`, `${date}:${index}`),
      })),
      { type: "context", elements: [plain("Expires at midnight ET.")] },
    ],
  };
}

export function dailyPickDone(outcome: OfferOutcome) {
  const text = "expired" in outcome ? "These candidates expired."
    : outcome.refusal ? `Not posted: ${outcome.refusal}` : `Posted: ${outcome.question}`;
  return { text, blocks: [{ type: "section", text: plain(text) }] satisfies types.KnownBlock[] };
}
