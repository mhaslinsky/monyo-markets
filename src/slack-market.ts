import type { types, ViewOutput, webApi } from "@slack/bolt";
import type { Action, JobDeclaration, MarketView, openEngine, Side } from "./engine.ts";
import { channelMembership } from "./membership.ts";
import { createModal, creditsLine, escapeSlack, marketList, marketPost, quoteMessage, tradeModal } from "./slack-views.ts";

type Client = {
  chat: Pick<webApi.WebClient["chat"], "postMessage" | "postEphemeral" | "update">;
  views: Pick<webApi.WebClient["views"], "open">;
  conversations: Pick<webApi.WebClient["conversations"], "open" | "members">;
};

type Options = {
  engine: Pick<ReturnType<typeof openEngine>, "act">;
  client: Client;
  marketChannel: string;
  adminIds: readonly string[];
  now: () => number;
  log: (message: string, error: unknown) => void;
};

type Reply = { text: string; blocks?: types.KnownBlock[] };
type Respond = (reply: Reply & { response_type: "ephemeral"; replace_original?: boolean }) => Promise<unknown>;

type Interaction = {
  actorId: string;
  interactionId: string;
  channel: string;
};

type Submission = Omit<Interaction, "channel"> & {
  view: Pick<ViewOutput, "private_metadata" | "state">;
  ack: () => Promise<void>;
};

const message = (error: unknown) => error instanceof Error ? error.message : "Market action failed.";

type TradeMetadata = { trade: "buy" | "sell"; marketId: string; channel: string };

function tradeMetadata(raw: string): TradeMetadata | undefined {
  try {
    return JSON.parse(raw) as TradeMetadata | undefined;
  } catch {
    return undefined;
  }
}

export function marketHandlers({ engine, client, marketChannel, adminIds, now, log }: Options) {
  const membership = channelMembership({ conversations: client.conversations, marketChannel, adminIds, now, log });
  const postUpdates = new Map<string, Promise<void>>();

  async function syncPost(actorId: string, marketId: string, channel?: string): Promise<void> {
    const previous = postUpdates.get(marketId);
    const { promise, resolve } = Promise.withResolvers<void>();
    postUpdates.set(marketId, promise);
    try {
      await previous;
      const market = engine.act(actorId, { kind: "market", marketId });
      if (market.post) {
        try {
          await client.chat.update({ ...market.post, ...marketPost(market) });
        } catch (error) {
          log("Market post update failed", error);
        }
      } else {
        try {
          const post = await client.chat.postMessage({ channel: marketChannel, ...marketPost(market) });
          if (!post.channel || !post.ts) throw new Error("Slack did not return a market post reference");
          engine.act(actorId, { kind: "post", marketId, channel: post.channel, ts: post.ts });
        } catch (error) {
          log("Market announcement failed", error);
          if (channel) await ephemeral(actorId, channel, { text: "Market created. Announcement failed." });
        }
      }
    } finally {
      resolve();
      if (postUpdates.get(marketId) === promise) postUpdates.delete(marketId);
    }
  }

  function ephemeral(actorId: string, channel: string, reply: Reply) {
    return client.chat.postEphemeral({ channel, user: actorId, ...reply });
  }

  async function admitted(actorId: string, reply: (content: Reply) => Promise<unknown>) {
    const text = await membership.refusal(actorId);
    if (!text) return true;
    await reply({ text });
    return false;
  }

  function personal(actorId: string, subcommand: string): string | undefined {
    switch (subcommand) {
      case "balance": {
        const player = engine.act(actorId, { kind: "balance" });
        return `Balance: ${player.balance} credits · Bankruptcies: ${player.bankruptcyCount}`;
      }
      case "positions": {
        const markets = new Map(engine.act(actorId, { kind: "markets" }).map((market) => [market.id, market]));
        return engine.act(actorId, { kind: "positions" }).map((position) =>
          `${escapeSlack(markets.get(position.marketId)?.question ?? position.marketId)} (${position.status}): ${position.shares.YES} YES · ${position.shares.NO} NO · ${position.netCredits} net credits`
        ).join("\n") || "No positions.";
      }
      case "leaderboard":
        return engine.act(actorId, { kind: "leaderboard" }).map((row) =>
          `<@${row.userId}> · ${row.equity} credits · Bankruptcies: ${row.bankruptcyCount}`
        ).join("\n") || "No players.";
    }
  }

  function list(actorId: string, page = 0) {
    return marketList(engine.act(actorId, { kind: "markets" }), actorId, adminIds.includes(actorId), page);
  }

  async function command(input: Interaction & { text: string; ack: () => Promise<void>; respond: Respond }) {
    const { actorId, interactionId, channel, ack, respond } = input;
    await ack();
    try {
      if (!await admitted(actorId, (reply) => respond({ response_type: "ephemeral", ...reply }))) return;
      const subcommand = input.text.trim();
      if (subcommand === "create") {
        await client.views.open({ trigger_id: interactionId, view: createModal(channel) });
        return;
      }
      if (subcommand === "list") {
        await respond({ response_type: "ephemeral", ...list(actorId) });
        return;
      }
      if (subcommand === "bankrupt") {
        const player = engine.act(actorId, { kind: "bankrupt" }, interactionId);
        try {
          await client.chat.postMessage({
            channel: marketChannel, text: `<@${actorId}> reset their balance. Bankruptcy count: ${player.bankruptcyCount}.`,
          });
        } catch (error) {
          log("Bankruptcy announcement failed", error);
        }
        await respond({ response_type: "ephemeral", text: `Balance reset to ${player.balance} credits.` });
        return;
      }
      const details = personal(actorId, subcommand);
      await respond({
        response_type: "ephemeral",
        text: details === undefined ? "/market create | list | balance | positions | leaderboard | bankrupt" : `${details}\n${creditsLine}`,
      });
    } catch (error) {
      await respond({ response_type: "ephemeral", text: escapeSlack(message(error)) });
    }
  }

  async function submitCreate({ actorId, interactionId, view, ack }: Submission) {
    await ack();
    const channel = view.private_metadata || marketChannel;
    const reply = (content: Reply) => ephemeral(actorId, channel, content);
    if (!await admitted(actorId, reply)) return;
    const values = view.state.values;
    let market: MarketView;
    try {
      market = engine.act(actorId, {
        kind: "create",
        question: values.question?.value?.value ?? "",
        criteria: values.criteria?.value?.value ?? "",
        closeAt: (values.close?.value?.selected_date_time ?? NaN) * 1000,
        jobDeclaration: values.job?.value?.selected_option?.value as JobDeclaration,
      }, interactionId);
    } catch (error) {
      await reply({ text: escapeSlack(message(error)) });
      return;
    }
    await syncPost(actorId, market.id, channel);
  }

  async function submitTrade({ actorId, interactionId, view, ack }: Submission) {
    await ack();
    const metadata = tradeMetadata(view.private_metadata);
    const channel = metadata?.channel || marketChannel;
    const reply = (content: Reply) => ephemeral(actorId, channel, content);
    if (!await admitted(actorId, reply)) return;
    const values = view.state.values;
    const rawAmount = values.amount?.value?.value?.trim() ?? "";
    const side = values.side?.value?.selected_option?.value as Side;
    let quoteReply: ReturnType<typeof quoteMessage>;
    try {
      if (!metadata?.channel) throw new Error("Quote channel missing.");
      const { trade, marketId } = metadata;
      if (!/^[1-9][0-9]*$/.test(rawAmount)) throw new Error("Enter a positive whole number.");
      const quote = engine.act(actorId, { kind: "quote", marketId, trade, side, amount: Number(rawAmount) }, interactionId);
      quoteReply = quoteMessage(engine.act(actorId, { kind: "market", marketId }), quote);
    } catch (error) {
      await reply({ text: escapeSlack(message(error)) });
      return;
    }
    await reply(quoteReply);
  }

  async function report(actorId: string, marketId: string) {
    const market = engine.act(actorId, { kind: "market", marketId });
    const results = await Promise.allSettled(adminIds.map(async (adminId) => {
      const { channel } = await client.conversations.open({ users: adminId });
      if (!channel?.id) throw new Error("Slack did not return a DM channel");
      await client.chat.postMessage({
        channel: channel.id,
        text: `Market reported by <@${actorId}>: ${escapeSlack(market.question)}\nCreated by <@${market.creatorId}> · ${market.id}`,
        unfurl_links: false, unfurl_media: false,
      });
    }));
    for (const result of results) {
      if (result.status === "rejected") log("Market report delivery failed", result.reason);
    }
    return results.every((result) => result.status === "fulfilled") ? "Reported." : "Report delivery incomplete.";
  }

  async function press(input: Interaction & { actionId: string; value: string; triggerId: string; ack: () => Promise<void>; respond: Respond }) {
    const { actorId, interactionId, channel, actionId, value, ack, respond, triggerId } = input;
    const reply = (content: Reply) => respond({ response_type: "ephemeral", replace_original: false, ...content });
    await ack();
    try {
      if (!await admitted(actorId, reply)) return;
      switch (actionId) {
        case "market_buy":
        case "market_sell":
          await client.views.open({
            trigger_id: triggerId, view: tradeModal(actionId === "market_buy" ? "buy" : "sell", value, channel),
          });
          return;
        case "market_confirm": {
          const result = engine.act(actorId, { kind: "confirm", quoteId: value }, interactionId);
          const marketId = result.quote.marketId;
          if (result.kind === "requoted") {
            const market = engine.act(actorId, { kind: "market", marketId });
            await respond({ response_type: "ephemeral", replace_original: true, ...quoteMessage(market, result.quote, true) });
            return;
          }
          await Promise.all([
            syncPost(actorId, marketId),
            respond({ response_type: "ephemeral", replace_original: true, text: `Filled ${result.quote.shares} ${result.quote.side} shares · ${result.quote.credits} credits.` }),
          ]);
          return;
        }
        case "market_report":
          await reply({ text: await report(actorId, value) });
          return;
        case "market_page_prev":
        case "market_page_next":
          await reply(list(actorId, Number(value)));
          return;
      }
      const actions: Record<string, Action> = {
        market_close: { kind: "close", marketId: value },
        market_void: { kind: "void", marketId: value },
        market_resolve_yes: { kind: "resolve", marketId: value, winner: "YES" },
        market_resolve_no: { kind: "resolve", marketId: value, winner: "NO" },
      };
      const action = Object.hasOwn(actions, actionId) ? actions[actionId] : undefined;
      if (!action) throw new Error("Unknown market action.");
      engine.act(actorId, action, interactionId);
      await Promise.all([syncPost(actorId, value), reply({ text: "Market updated." })]);
    } catch (error) {
      await reply({ text: escapeSlack(message(error)) });
    }
  }

  return { command, submitCreate, submitTrade, press, verifyMembership: membership.verify };
}
