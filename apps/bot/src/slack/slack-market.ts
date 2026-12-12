import { canUseCreatorFallback, getEntry, isAdminId, isPromoSlide, LEAGUE_MARKET_REFUSAL, marketLinks, number, parlayCriteria, PROMO_LIMIT, PROMO_TEXT_LIMITS, tradeReceiptLines, tradeTotal, tradeUndoTime } from "@monyo-markets/contract";
import { signed } from "@monyo-markets/contract/results";
import { webApi } from "@slack/bolt";
import type { AckFn, types, ViewErrorsResponseAction, ViewOutput, ViewUpdateResponseAction } from "@slack/bolt";
import type { Action, MarketDependentsNotice, MarketSettlementNotice, MarketView, openEngine, SiteManage, SiteTrade, TeamingNotice } from "../engine/index.ts";
import { assertCanEditExclusions, ShopPriceChanged, ShopRequestConflict } from "../engine/index.ts";
import { channelMembership } from "../membership/index.ts";
import { UnconfirmedSaveError } from "../storage/index.ts";
import { themeOptions } from "@monyo-markets/contract";
import { createModal, createStatusModal, creditsLine, deleteModal, escapeSlack, excludeModal, marketList, marketPost, noEventOption, quoteMessage, resolveModal, tradeModal } from "./slack-views.ts";
import type { BalanceView, Player, ResultPushSubscription, ShopAction, TasteAuditAction, TradeWindow } from "@monyo-markets/contract";
import type { SendResultPush } from "./result-push.ts";
import { createModeration, creationPaused } from "./create-moderation.ts";
import { marketOddsRefusal } from "./market-odds.ts";
import type { marketOddsCheck } from "./market-odds.ts";
import type { tasteJudge } from "./taste-judge.ts";
import type { tasteVerdictLog } from "./taste-verdict-log.ts";

type Client = {
  chat: Pick<webApi.WebClient["chat"], "postMessage" | "postEphemeral" | "update">;
  views: Pick<webApi.WebClient["views"], "open">;
  conversations: Pick<webApi.WebClient["conversations"], "open">;
};

type ListUsers = webApi.WebClient["users"]["list"];

type HandlerOptions = {
  engine: Pick<ReturnType<typeof openEngine>,
    "act" | "siteTrade" | "auditTaste" | "checkCreate" | "readCreateOutcome" | "recordCreateRefusal" | "readMarket"
    | "sitePlayerAdmin" | "adminIds" | "readPromos" | "moderatorIds" | "themeStatus" | "readBalance" | "readSiteCreate" | "readSiteManage" | "recordSiteAnnouncementFailure"
    | "hasBankruptcyReplay" | "bankruptcyPartners" | "readMarketQuestion" | "readLinkedMarkets" | "hasMarketDependents" | "checkResolve"
    | "removeExpiredResultPush" | "readLiveEvents" | "readPublicTitle" | "readMarketPostIds"
    | "pendingLeaguePodiums" | "claimLeaguePodium" | "finishLeaguePodiumAttempt"
  >;
  judge: ReturnType<typeof tasteJudge>;
  checkMarketOdds: ReturnType<typeof marketOddsCheck>;
  recordVerdict: ReturnType<typeof tasteVerdictLog>;
  client: Client;
  dailyChat?: Pick<Client["chat"], "postMessage">;
  podiumChat?: Pick<Client["chat"], "postMessage">;
  titleRefreshChat?: Pick<Client["chat"], "update">;
  createViews: Pick<webApi.WebClient["views"], "update">;
  marketChannel: string;
  siteOrigin?: string;
  sendResultPush?: SendResultPush;
  listUsers: ListUsers;
  monotonicNow: () => number;
  schedule?: Parameters<typeof channelMembership>[0]["schedule"];
  log: (message: string, error: unknown) => void;
};
type MembershipOptions = Parameters<typeof channelMembership>[0];
type MembershipSource = { localMember: Extract<MembershipOptions, { localMember: unknown }>["localMember"] } | {
  membershipClient: Pick<webApi.WebClient["conversations"], "members">;
  websiteMembershipClient?: (signal: AbortSignal) => Pick<webApi.WebClient["conversations"], "members">;
};
export type SlackMarketOptions = Omit<HandlerOptions, "engine" | "recordVerdict"> & MembershipSource;

type Reply = { text: string; blocks?: types.KnownBlock[]; mrkdwn?: boolean };
type Respond = (reply: Reply & { response_type: "ephemeral"; replace_original?: boolean }) => Promise<unknown>;

type Interaction = {
  actorId: string;
  interactionId: string;
  channel: string;
};

type Submission = Omit<Interaction, "channel"> & {
  view: Pick<ViewOutput, "id" | "hash" | "private_metadata" | "state">;
  ack: AckFn<ViewErrorsResponseAction | ViewUpdateResponseAction>;
};

const message = (error: unknown) => error instanceof Error ? error.message : "Market action failed.";
const marketPosted = "Market posted.";
const podiumPlaces = { 1: "1st", 2: "2nd", 3: "3rd" };
const titleRetryDelayMs = 250;
const moderatorActions = new Set([
  "market_resolve_choice", "market_resolve_yes", "market_resolve_no", "market_void",
  "market_page_prev", "market_page_next", "market_exclude",
]);

async function findSlackUser(listUsers: ListUsers, name: string): Promise<string | undefined> {
  const wanted = name.toLowerCase();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  let match: string | undefined;

  try {
    while (true) {
      const page = await listUsers({ cursor, limit: 200 });
      if (!page.ok || !Array.isArray(page.members)) return undefined;

      for (const member of page.members) {
        if (member.deleted || member.is_bot || member.id === "USLACKBOT") continue;
        const names = [
          member.name,
          member.real_name,
          member.profile?.display_name,
          member.profile?.real_name,
        ];
        const matches = names.some((candidate) => {
          const trimmed = candidate?.trim();
          return !!trimmed && trimmed.toLowerCase() === wanted;
        });
        if (!matches) continue;
        if (!isAdminId(member.id) || (match !== undefined && match !== member.id)) return undefined;
        match = member.id;
      }

      const nextCursor = page.response_metadata?.next_cursor;
      if (nextCursor === undefined || nextCursor === "") return match;
      if (typeof nextCursor !== "string" || cursors.has(nextCursor)) return undefined;
      cursors.add(nextCursor);
      cursor = nextCursor;
    }
  } catch {
    return undefined;
  }
}

function labeledShares(shares: Record<string, number>, labels: string[]): string {
  return labels.map((label) => `${shares[label]} ${escapeSlack(label)}`).join(" · ");
}

function holdingsText(holdings: BalanceView["choiceHoldings"]): string {
  return holdings?.map(({ question, choices, shares }) =>
    `\n${escapeSlack(question)}: ${labeledShares(shares, choices)}`).join("") ?? "";
}

function createField(error: string): string {
  if (error === "Betting must close in the future." || error.startsWith("Time must")) return "close";
  if (error.startsWith("Decided by")) return "decide";
  if (error.startsWith("Resolution criteria")) return "criteria";
  if (error === "Invalid excluded player IDs.") return "excluded";
  if (error.startsWith("Enter 2 to 10")) return "choices";
  if (error === "Select a market type") return "marketKind";
  if (error === "Event not found." || error === "Event has ended." || error === LEAGUE_MARKET_REFUSAL) return "eventId";
  return "question";
}

export function marketHandlers(options: HandlerOptions & MembershipSource) {
  const { engine, judge, recordVerdict, client, dailyChat = client.chat, podiumChat = client.chat,
    titleRefreshChat = client.chat, createViews, marketChannel,
    siteOrigin, sendResultPush, listUsers, monotonicNow, schedule = setTimeout, log, checkMarketOdds } = options;
  const isAdmin = (actorId: string) => engine.adminIds().includes(actorId);
  const isModerator = (actorId: string) => engine.moderatorIds().includes(actorId);
  const roles = () => ({ admins: [...engine.adminIds()], moderators: [...engine.moderatorIds()] });
  const membership = channelMembership({
    marketChannel, isAdmin, monotonicNow, schedule, log,
    ...("localMember" in options ? { localMember: options.localMember }
      : { conversations: options.membershipClient, websiteConversations: options.websiteMembershipClient }),
  });
  const moderateCreate = createModeration(judge, monotonicNow, (action: TasteAuditAction, question: string, reason: string) =>
    engine.auditTaste(action, question, reason), recordVerdict);
  const inFlightCreates = new Map<string, string>();
  const postUpdates = new Map<string, Promise<void>>();
  const pendingTitlePosts = new Map<string, string>();
  let activeTitlePost: string | undefined;
  let titleRefreshes: Promise<void> | undefined;
  let podiumDelivery = Promise.resolve();
  let leaguePodiumsRunning = false;

  function startLeaguePodiums() {
    leaguePodiumsRunning = !("localMember" in options);
    return publishLeaguePodiums();
  }

  function stopLeaguePodiums() {
    leaguePodiumsRunning = false;
    return podiumDelivery;
  }

  function publishLeaguePodiums() {
    if (!leaguePodiumsRunning) return podiumDelivery;
    podiumDelivery = podiumDelivery.then(async () => {
      if (!leaguePodiumsRunning) return;
      for (const leagueId of engine.pendingLeaguePodiums()) {
        if (!leaguePodiumsRunning) break;
        try {
          const podium = engine.claimLeaguePodium(leagueId);
          if (!podium) continue;
          const rows = podium.rows.map(({ userId, net, place }) => {
            const name = isAdminId(userId) ? `<@${userId}>` : escapeSlack(userId);
            return `${podiumPlaces[place]} · ${name} · ${signed.format(net)} credits`;
          });
          const text = `${escapeSlack(podium.leagueName)} podium\n${rows.join("\n") || "No ranked players."}`;
          const post = await podiumChat.postMessage({ channel: marketChannel, text, unfurl_links: false, unfurl_media: false });
          if (!post.ok || !post.channel || !post.ts) throw new Error("Slack did not confirm the podium post.");
          engine.finishLeaguePodiumAttempt(leagueId, { channel: post.channel, ts: post.ts });
        } catch (error) {
          log(`League podium delivery failed for ${leagueId}`, error);
          const retryAfter = error instanceof webApi.WebAPIRateLimitedError ? error.retryAfter
            : error instanceof webApi.WebAPIHTTPError && error.statusCode === 429 ? Number(error.headers["retry-after"] ?? 0) : undefined;
          if (retryAfter !== undefined) {
            engine.finishLeaguePodiumAttempt(leagueId, null, retryAfter);
            break;
          }
        }
      }
    }).catch(error => log("League podium queue failed", error));
    return podiumDelivery;
  }

  async function announceBankruptcy(actorId: string, count: number) {
    try {
      const post = await client.chat.postMessage({
        channel: marketChannel, text: `<@${actorId}> reset their balance. Bankruptcy count: ${count}.`,
      });
      if (!post.ok) throw new Error("Slack refused the bankruptcy announcement");
      return true;
    } catch (error) {
      log("Bankruptcy announcement failed", error);
      return false;
    }
  }

  async function notifyBankruptcy(actorId: string, player: Player) {
    const reset = player.lastBankruptcy;
    if (!reset) throw new Error("Missing bankruptcy record");
    const recipients = new Set([...engine.adminIds(), ...engine.moderatorIds()]);
    const partners = engine.bankruptcyPartners(actorId, reset.at);
    const summary = partners
      .map(([partnerId, amount]) => `<@${partnerId}> +${number.format(amount)}`)
      .join(", ");
    const text = `<@${actorId}> went bankrupt (${number.format(player.balance - reset.delta)} credits left). `
      + (summary ? `Biggest trade partners this week: ${summary}.` : "No trade partners this week.");
    const results = await Promise.allSettled([...recipients].map(async userId => {
      const { ok, channel } = await client.conversations.open({ users: userId });
      if (!ok || !channel?.id) throw new Error("Slack did not return a DM channel");
      const post = await client.chat.postMessage({ channel: channel.id, text });
      if (!post.ok) throw new Error("Slack refused the bankruptcy DM");
    }));
    for (const result of results) {
      if (result.status === "rejected") log("Bankruptcy DM delivery failed", result.reason);
    }
  }

  function sendBankruptcyNotice(actorId: string, player: Player) {
    return notifyBankruptcy(actorId, player).catch((error: unknown) => log("Bankruptcy DM delivery failed", error));
  }

  async function writeMarketPost(actorId: string, marketId: string, {
    channel, reportFailure = false, existingOnly = false, titleRefresh = false,
  }: { channel?: string; reportFailure?: boolean; existingOnly?: boolean; titleRefresh?: boolean } = {},
  ): Promise<boolean> {
    const previous = postUpdates.get(marketId);
    const { promise, resolve } = Promise.withResolvers<void>();
    postUpdates.set(marketId, promise);
    try {
      if (previous) await previous;
      const market = engine.readMarket(marketId, true);
      if ((existingOnly || titleRefresh || market.deletedAt) && !market.post) return true;
      const linkedMarkets = engine.readLinkedMarkets(marketLinks(market));
      const content = marketPost(market, siteOrigin, canUseCreatorFallback(roles(), market.creatorId), {
        linkedMarkets, readTitle: engine.readPublicTitle,
      });
      if (market.post) {
        try {
          const chat = titleRefresh ? titleRefreshChat : client.chat;
          const update = await chat.update({ ...market.post, ...content });
          if (!update.ok) throw new Error("Slack refused the market post update");
        } catch (error) {
          if (titleRefresh) throw error;
          log("Market post update failed", error);
          return false;
        }
      } else {
        let posted;
        try {
          const chat = reportFailure ? dailyChat : client.chat;
          const post = await chat.postMessage({ channel: marketChannel, ...content });
          if (!post.channel || !post.ts) throw new Error("Slack did not return a market post reference");
          posted = engine.act(actorId, { kind: "post", marketId, channel: post.channel, ts: post.ts });
        } catch (error) {
          if (reportFailure) throw error;
          log("Market announcement failed", error);
          if (channel) await ephemeral(actorId, channel, { text: "Market created. Announcement failed." });
          return false;
        }
        if (activeTitlePost !== marketId && !pendingTitlePosts.has(marketId) && posted.status !== "voided" &&
            [posted.creatorId, ...posted.excludedIds].some(userId => engine.readPublicTitle(userId))) {
          queueTitlePosts(actorId, [marketId]);
        }
      }
      return true;
    } finally {
      resolve();
      if (postUpdates.get(marketId) === promise) postUpdates.delete(marketId);
    }
  }

  async function syncPost(actorId: string, marketId: string, channel?: string, reportFailure = false): Promise<void> {
    await writeMarketPost(actorId, marketId, { channel, reportFailure });
  }

  async function refreshTitlePost(actorId: string, marketId: string) {
    try {
      await writeMarketPost(actorId, marketId, { titleRefresh: true });
    } catch (error) {
      const retryAfterMs = error instanceof webApi.WebAPIRateLimitedError ? error.retryAfter * 1_000 : 0;
      await new Promise<void>(resolve => setTimeout(resolve, Math.max(titleRetryDelayMs, retryAfterMs)));
      await writeMarketPost(actorId, marketId, { titleRefresh: true });
    }
  }

  function queueTitlePosts(actorId: string, marketIds: readonly string[]) {
    for (const marketId of marketIds) pendingTitlePosts.set(marketId, actorId);
    if (!titleRefreshes && pendingTitlePosts.size) {
      titleRefreshes = Promise.resolve().then(async () => {
        try {
          for (const [marketId, refreshActorId] of pendingTitlePosts) {
            pendingTitlePosts.delete(marketId);
            activeTitlePost = marketId;
            try {
              await refreshTitlePost(refreshActorId, marketId);
            } catch (error) {
              log("Market title refresh failed", { marketId, error });
            }
          }
        } finally {
          activeTitlePost = undefined;
          titleRefreshes = undefined;
        }
      });
    }
    return titleRefreshes;
  }

  function refreshTitlePosts(actorId: string, playerId?: string) {
    return queueTitlePosts(actorId, engine.readMarketPostIds(postUpdates.keys(), playerId));
  }

  async function sendReply(send: () => Promise<unknown>) {
    try {
      await send();
    } catch (error) {
      log("Slack market reply failed", error);
    }
  }

  function ephemeral(actorId: string, channel: string, reply: Reply) {
    return sendReply(() => client.chat.postEphemeral({ channel, user: actorId, ...reply }));
  }

  async function admitted(
    actorId: string,
    reply: (content: Reply) => Promise<unknown>,
    opening = false,
  ) {
    const text = await membership.refusal(actorId, opening);
    if (!text) return true;
    await reply({ text });
    return false;
  }

  function fieldError(ack: Submission["ack"], field: string, text: string) {
    return sendReply(() => ack({ response_action: "errors", errors: { [field]: text } }));
  }

  function personal(actorId: string, subcommand: string): string | undefined {
    switch (subcommand) {
      case "balance": {
        const player = engine.act(actorId, { kind: "balance" });
        return `Balance: ${player.balance} credits · Bankruptcies: ${player.bankruptcyCount}${holdingsText(player.choiceHoldings)}`;
      }
      case "positions": {
        const markets = new Map(engine.act(actorId, { kind: "markets" }).map((market) => [market.id, market]));
        return engine.act(actorId, { kind: "positions" }).map((position) => {
          const marketName = escapeSlack(markets.get(position.marketId)?.question ?? position.marketId);
          const holdings = labeledShares(position.shares, position.choices ?? ["YES", "NO"]);
          return `${marketName} (${position.status}): ${holdings} · ${position.netCredits} net credits`;
        }).join("\n") || "No positions.";
      }
      case "leaderboard":
        return engine.act(actorId, { kind: "leaderboard" }).map((row) =>
          `<@${row.userId}> · ${row.equity} credits · Bankruptcies: ${row.bankruptcyCount}${holdingsText(row.choiceHoldings)}`
        ).join("\n") || "No players.";
    }
  }

  function list(actorId: string, page = 0) {
    return marketList(
      engine.act(actorId, { kind: "markets" }),
      actorId,
      isAdmin(actorId),
      page,
      isModerator(actorId),
      siteOrigin,
      roles(),
    );
  }

  async function moderatorCommand(actorId: string, interactionId: string, subcommand: string): Promise<string> {
    if (!isAdmin(actorId)) return "Only an admin can change moderators.";

    if (/^moderator\s+list$/.test(subcommand)) {
      const moderators = engine.moderatorIds();
      return moderators.length
        ? `Moderators: ${moderators.map((userId) => `<@${userId}>`).join(", ")}`
        : "No moderators yet.";
    }

    const usage = "Usage: /market moderator add @user, remove @user, or list.";
    const change = /^moderator\s+(add|remove)\s+(.+)$/.exec(subcommand);
    if (!change) return usage;

    const [, operation, target] = change;
    const mention = /^<@([^|<>\s]+)(?:\|[^<>]*)?>$/.exec(target);
    let userId = mention?.[1] ?? target;
    if (!isAdminId(userId) && target.startsWith("@")) {
      const handle = target.slice(1).trim();
      if (!handle) return usage;
      const match = await findSlackUser(listUsers, handle);
      if (!isAdminId(match)) {
        return `I couldn't find exactly one person named ${escapeSlack(target)}. Use their member ID.`;
      }
      userId = match;
    }
    if (!isAdminId(userId)) return usage;
    const enabled = operation === "add";
    engine.act(actorId, {
      kind: "setModerator",
      userId,
      enabled,
      reason: "Slack moderator command",
      source: "slack",
    }, interactionId);
    return enabled ? `Added <@${userId}> as a moderator.` : `Removed <@${userId}> as a moderator.`;
  }

  function promoCommand(actorId: string, interactionId: string, subcommand: string): string | Reply {
    if (!isAdmin(actorId)) return "Only an admin can manage promo slides.";
    const usage = [
      "Usage: /market promo add <kicker> | <headline> | <line>",
      "/market promo list",
      "/market promo remove <n>",
      `Character limits: ${Object.values(PROMO_TEXT_LIMITS).join(" / ")}.`,
    ].join("\n");
    const [, operation, content] = /^promo(?:\s+(\S+)(?:\s+([\s\S]+))?)?$/.exec(subcommand) ?? [];
    const promos = engine.readPromos();
    if (operation === "list" && !content) {
      if (!promos.length) return "No custom promo slides.";
      const rows = promos.map(({ kicker, headline, line }, index) => `${index + 1}. ${kicker} | ${headline} | ${line}`);
      return {
        text: rows.join("\n"),
        mrkdwn: false,
        blocks: rows.map(text => ({
          type: "section",
          text: { type: "plain_text", emoji: false, text },
        })),
      };
    }
    if (operation === "add" && content) {
      const parts = content.split("|").map(part => part.trim());
      const [kicker, headline, line] = parts;
      const slide = { kicker, headline, line };
      if (parts.length !== 3 || !isPromoSlide(slide)) return usage;
      if (promos.length >= PROMO_LIMIT) return `Limit: ${PROMO_LIMIT} custom slides.\n${usage}`;
      engine.act(actorId, { kind: "setPromos", promos: [...promos, slide] }, interactionId);
      return "Promo slide added.";
    }
    if (operation === "remove" && content && /^[1-9]\d*$/.test(content)) {
      const index = Number(content) - 1;
      if (index >= promos.length) return usage;
      engine.act(actorId, { kind: "setPromos", promos: promos.filter((_, current) => current !== index) }, interactionId);
      return "Promo slide removed.";
    }
    return usage;
  }

  async function command(input: Interaction & { text: string; ack: () => Promise<void>; respond: Respond }) {
    const { actorId, interactionId, channel, ack } = input;
    const respond: Respond = (reply) => sendReply(() => input.respond(reply));
    await ack();
    try {
      const subcommand = input.text.trim();
      const reply = (content: Reply) => respond({ response_type: "ephemeral", ...content });
      if (/^moderator(?:\s|$)/.test(subcommand)) {
        await reply({ text: await moderatorCommand(actorId, interactionId, subcommand) });
        return;
      }
      if (/^promo(?:\s|$)/.test(subcommand)) {
        const result = promoCommand(actorId, interactionId, subcommand);
        await reply(typeof result === "string" ? { text: result } : result);
        return;
      }
      const announcementCommand = /^announcement(?:\s+(\S+)(?:\s+([\s\S]+))?)?$/.exec(subcommand);
      if (announcementCommand) {
        const [, operation, content] = announcementCommand;
        if ((operation === "set" && content) || (operation === "clear" && !content)) {
          engine.act(actorId, { kind: "setAnnouncement", text: content ?? null }, interactionId);
          await reply({ text: operation === "set" ? "Announcement set." : "Announcement cleared." });
        } else {
          await reply({ text: "Usage: /market announcement set <text> or /market announcement clear." });
        }
        return;
      }
      const themeCommand = /^theme(?:\s+([\s\S]+))?$/.exec(subcommand);
      if (themeCommand) {
        const selection = themeCommand[1]?.toLowerCase();
        if (selection !== undefined) {
          if (!isAdmin(actorId)) {
            await reply({ text: "Only an admin can change the theme." });
            return;
          }
          engine.act(actorId, { kind: "setTheme", selection });
        }
        const { name, source } = engine.themeStatus();
        await reply({ text: `Theme: ${name ?? "off"} (${source})\n${themeOptions}` });
        return;
      }
      const notifyCommand = /^notify(?:\s+([\s\S]+))?$/.exec(subcommand);
      if (notifyCommand) {
        const setting = notifyCommand[1];
        if (setting !== "on" && setting !== "off") {
          await reply({ text: "Usage: /market notify on or off." });
          return;
        }
        if (setting === "on" && !await admitted(actorId, reply)) return;
        engine.act(actorId, { kind: "setResultDms", enabled: setting === "on" }, interactionId);
        await reply({ text: `Result DMs ${setting}.` });
        return;
      }
      const moderatorListing = subcommand === "list" && isModerator(actorId);
      if (!moderatorListing && !await admitted(actorId, reply, subcommand === "create")) {
        return;
      }
      if (subcommand === "create") {
        await client.views.open({ trigger_id: interactionId, view: createModal(channel, engine.readLiveEvents()) });
        return;
      }
      if (subcommand === "list") {
        await respond({ response_type: "ephemeral", ...list(actorId) });
        return;
      }
      if (subcommand === "bankrupt") {
        const replayed = engine.hasBankruptcyReplay(actorId, interactionId);
        const player = engine.act(actorId, { kind: "bankrupt" }, interactionId);
        const announcement = announceBankruptcy(actorId, player.bankruptcyCount);
        const notice = replayed ? undefined : sendBankruptcyNotice(actorId, player);
        await announcement;
        await respond({ response_type: "ephemeral", text: `Balance reset to ${player.balance} credits.` });
        await notice;
        return;
      }
      const details = personal(actorId, subcommand);
      await respond({
        response_type: "ephemeral",
        text: details === undefined
          ? "/market create | list | balance | positions | leaderboard | bankrupt | notify | theme | announcement | moderator"
          : `${details}\n${creditsLine}`,
      });
    } catch (error) {
      await respond({ response_type: "ephemeral", text: escapeSlack(message(error)) });
    }
  }

  async function moderateAndCreate(
    actorId: string,
    interactionId: string,
    action: Extract<Action, { kind: "create" }>,
    digest?: string,
  ): Promise<MarketView | string> {
    const { question, marketKind, choices, legs } = action;
    const criteria = legs ? parlayCriteria() : action.criteria;
    const answerChoices = marketKind === "choice" ? choices : undefined;
    async function judgeCreate() {
      const links = marketLinks(action);
      const linked = engine.readLinkedMarkets(links);
      const conditions = links.flatMap(({ marketId, outcome }) => {
        const market = getEntry(linked, marketId);
        return market ? [{ question: market.question, outcome }] : [];
      });
      if (conditions.length !== links.length) return { refusal: "Linked market not found." };
      return moderateCreate(actorId, question, criteria, answerChoices, conditions);
    }
    const [moderation, odds] = await Promise.allSettled([
      judgeCreate(),
      legs ? undefined : checkMarketOdds({ question, criteria, choices: answerChoices }),
    ]);
    if (odds.status === "rejected") log("market-on-market check skipped: helper failed", undefined);
    const oddsRefusal = odds.status === "fulfilled" ? odds.value : undefined;
    if (moderation.status === "rejected") {
      log("Market moderation failed", moderation.reason);
      return oddsRefusal ?? creationPaused;
    }
    try {
      return oddsRefusal ?? moderation.value.refusal ?? engine.act(actorId, action, interactionId, digest);
    } catch (error) {
      if (digest !== undefined && error instanceof UnconfirmedSaveError) throw error;
      return message(error);
    } finally {
      try { moderation.value.record?.(); } catch (error) { log("Market taste audit failed", error); }
    }
  }

  async function submitCreate({ actorId, interactionId, view, ack }: Submission) {
    const channel = view.private_metadata;
    const announce = (marketId: string) => syncPost(actorId, marketId, channel)
      .catch((error: unknown) => log("Market announcement failed", error));
    // Slack keeps the view ID when it restores the form, and gives the form a new hash.
    const refusalId = `${interactionId}:${view.hash}`;
    const values = view.state.values;
    function outcomeView(result: MarketView | string) {
      if (typeof result !== "string") return createStatusModal(marketPosted);
      let events: ReturnType<typeof engine.readLiveEvents> = [];
      try {
        events = engine.readLiveEvents();
      } catch (error) {
        // The submitted fields can still be restored when the event list is unavailable.
        log("Market create event list unavailable", error);
      }
      return createModal(channel, events, values, result);
    }
    const checking: ViewUpdateResponseAction = { response_action: "update", view: createStatusModal("Checking...") };
    const question = values.question?.value?.value ?? "";
    const criteria = values.criteria?.value?.value ?? "";
    const marketKind = values.marketKind?.value?.selected_option?.value as MarketView["kind"];
    const choices = values.choices?.value?.value?.trim().split(/\r?\n/).map((choice) => choice.trim());
    const eventId = values.eventId?.value?.selected_option?.value;
    const action = {
      kind: "create", marketKind, choices, question, criteria,
      closeAt: (values.close?.value?.selected_date_time ?? NaN) * 1000,
      decideAt: (values.decide?.value?.selected_date_time ?? NaN) * 1000,
      excludedIds: values.excluded?.value?.selected_users ?? [],
      creatorWontBet: values.creatorWontBet?.value?.selected_options?.some(({ value }) => value === "yes"),
      ...(eventId && eventId !== noEventOption && { eventId }),
    } as const;
    try {
      const readOutcome = () => engine.readCreateOutcome(actorId, interactionId, refusalId);
      let prior = readOutcome();
      if (prior === undefined && !inFlightCreates.has(actorId)) {
        if (!await admitted(actorId, (reply) => fieldError(ack, "question", reply.text))) return;
        prior = readOutcome();
      }
      if (prior !== undefined) {
        await sendReply(() => ack({ response_action: "update", view: outcomeView(prior) }));
        if (typeof prior !== "string") await announce(prior.id);
        return;
      }
      const active = inFlightCreates.get(actorId);
      if (active !== undefined) {
        if (active === refusalId) await sendReply(() => ack(checking));
        else await fieldError(ack, "question", "Still checking your last market.");
        return;
      }
      engine.checkCreate(actorId, action, interactionId);
    } catch (error) {
      const refusal = message(error);
      await fieldError(ack, createField(refusal), refusal);
      return;
    }
    inFlightCreates.set(actorId, refusalId);
    let result: MarketView | string;
    try {
      await ack(checking);
      result = await moderateAndCreate(actorId, interactionId, action);
      if (typeof result === "string") {
        try { engine.recordCreateRefusal(actorId, refusalId, result); }
        catch (error) { log("Market create refusal save failed", error); }
      }
    } finally {
      inFlightCreates.delete(actorId);
    }
    if (typeof result !== "string") remindCreator(actorId, result.question);
    const announcement = typeof result === "string" ? undefined : announce(result.id);
    try {
      await createViews.update({ view_id: view.id, view: outcomeView(result) });
      if (result === marketOddsRefusal) await ephemeral(actorId, channel, { text: result });
    } catch (error) {
      log("Market create view update failed", error);
      await ephemeral(actorId, channel, { text: escapeSlack(typeof result === "string" ? result : marketPosted) });
    }
    await announcement;
  }

  async function submitExclude({ actorId, interactionId, view, ack }: Submission) {
    if (!isModerator(actorId) && !await admitted(actorId, (reply) => fieldError(ack, "excluded", reply.text))) return;
    const marketId = view.private_metadata;
    try {
      engine.act(actorId, {
        kind: "exclude", marketId, excludedIds: view.state.values.excluded?.value?.selected_users ?? [],
      }, interactionId);
    } catch (error) {
      await fieldError(ack, "excluded", message(error));
      return;
    }
    await ack();
    await syncPost(actorId, marketId);
  }

  async function submitTrade({ actorId, interactionId, view, ack }: Submission) {
    if (!await admitted(actorId, (reply) => fieldError(ack, "amount", reply.text))) return;
    const values = view.state.values;
    const rawAmount = values.amount?.value?.value?.trim() ?? "";
    const side = values.side?.value?.selected_option?.value ?? "";
    let reply: ReturnType<typeof quoteMessage>;
    let channel: string;
    try {
      const metadata = JSON.parse(view.private_metadata) as { trade: "buy" | "sell"; marketId: string; channel: string };
      const { trade, marketId } = metadata;
      channel = metadata.channel;
      if (!channel) throw new Error("Quote channel missing.");
      if (!/^[1-9][0-9]*$/.test(rawAmount)) throw new Error("Enter a positive whole number.");
      const quote = engine.act(actorId, { kind: "quote", marketId, trade, side, amount: Number(rawAmount) }, interactionId);
      reply = quoteMessage(engine.act(actorId, { kind: "market", marketId }), quote);
    } catch (error) {
      const refusal = message(error);
      await fieldError(ack, refusal === "Side must be YES or NO" || refusal === "Select a choice" ? "side" : "amount", refusal);
      return;
    }
    await ack();
    await ephemeral(actorId, channel, reply);
  }

  async function submitResolve({ actorId, interactionId, view, ack }: Submission) {
    if (!isModerator(actorId) && !await admitted(actorId, (reply) => fieldError(ack, "winner", reply.text))) {
      return;
    }
    const marketId = view.private_metadata;
    const winner = view.state.values.winner?.value?.selected_option?.value ?? "";
    try {
      assertSlackSettlement(marketId);
      engine.act(actorId, { kind: "resolve", marketId, winner }, interactionId);
    } catch (error) {
      await fieldError(ack, "winner", message(error));
      return;
    }
    await ack();
    await syncPost(actorId, marketId);
  }

  async function submitDelete({ actorId, interactionId, view, ack }: Submission) {
    if (!await admitted(actorId, reply => fieldError(ack, "reason", reply.text))) return;
    const marketId = view.private_metadata;
    const reason = view.state.values.reason?.value?.value ?? "";
    try {
      engine.act(actorId, { kind: "deleteMarket", marketId, reason, source: "slack" }, interactionId);
    } catch (error) {
      await fieldError(ack, "reason", message(error));
      return;
    }
    await ack();
    await syncPost(actorId, marketId);
  }

  function assertSlackSettlement(marketId: string) {
    if (siteOrigin && engine.hasMarketDependents(marketId)) {
      throw new Error("Settle this market on the site.");
    }
  }

  async function notifyMarketDependents({ actorId, parentId, changes }: MarketDependentsNotice) {
    async function announce(text: string) {
      try {
        const post = await client.chat.postMessage({
          channel: marketChannel, text, unfurl_links: false, unfurl_media: false,
        });
        if (!post.ok) throw new Error("Slack refused the linked market announcement");
      } catch (error) {
        log("Linked market announcement failed", error);
      }
    }
    await Promise.all(changes.map(async ({ marketId, kind }) => {
      try {
        await writeMarketPost(actorId, marketId, { existingOnly: true });
      } catch (error) {
        log("Linked market post update failed", error);
      }
      if (kind === "refresh" || kind === "conditionVoided") return;
      const label = siteOrigin
        ? `<${siteOrigin}/markets/${encodeURIComponent(marketId)}|Parlay>`
        : `Parlay ${escapeSlack(engine.readMarketQuestion(marketId) ?? marketId).replace(/[\r\n]/g, " ")}`;
      const transition = { yes: "resolved YES", no: "resolved NO", voided: "voided and refunded", reversed: "payouts reversed" };
      await announce(`${label} · ${transition[kind]}`);
    }));
    const count = changes.filter(change => change.kind === "conditionVoided").length;
    if (!count) return;
    const summary = count === 1 ? "1 market voided" : `${count} markets voided`;
    const link = siteOrigin && parentId && engine.readMarketQuestion(parentId)
      ? ` · <${siteOrigin}/markets/${encodeURIComponent(parentId)}|View condition market>` : "";
    await announce(`Condition not met · ${summary}${link}`);
  }

  async function notifyPlayers(messages: ReadonlyMap<string, string>, failure: string) {
    const results = await Promise.allSettled(Array.from(messages, async ([userId, text]) => {
      const { channel } = await client.conversations.open({ users: userId });
      if (!channel?.id) throw new Error("Slack did not return a DM channel");
      const post = await client.chat.postMessage({ channel: channel.id, text, unfurl_links: false, unfurl_media: false });
      if (!post.ok) throw new Error("Slack refused the DM");
    }));
    for (const result of results) {
      if (result.status === "rejected") log(failure, result.reason);
    }
    return results.every(result => result.status === "fulfilled");
  }

  async function notifyMarketSettlement(notice: MarketSettlementNotice) {
    const { question } = notice;
    const url = siteOrigin && engine.readMarketQuestion(notice.marketId) && `${siteOrigin}/markets/${encodeURIComponent(notice.marketId)}`;
    const link = url ? `\n<${url}|View market>` : "";
    const messages = new Map<string, string>();
    const pushes: { userId: string; subscription: ResultPushSubscription; body: string }[] = [];
    for (const [userId, { amount, outcomes, resultDms, resultPush }] of notice.players) {
      let text: string;
      if (notice.kind === "reversed") {
        text = `${question} payouts were reversed.`;
      } else if (notice.kind === "voided") {
        text = `${question} was voided.`;
        if (amount > 0) text += ` Your ${amount} credits are refunded.`;
      } else {
        const result = amount > 0 ? `You won ${amount} credits.`
          : `Your ${outcomes.join(" and ")} shares paid nothing.`;
        text = `${question} resolved ${notice.winner}. ${result}`;
      }
      if (amount < 0) text += ` ${-amount} credits were taken back.`;
      if (resultDms) messages.set(userId, escapeSlack(text) + link);
      for (const subscription of resultPush) pushes.push({ userId, subscription, body: text });
    }
    const dmDelivery = notifyPlayers(messages, "Market settlement DM failed");
    if (!url || !sendResultPush) {
      await dmDelivery;
      return;
    }
    await Promise.all([dmDelivery, ...pushes.map(async ({ userId, subscription, body }) => {
      try {
        await sendResultPush(subscription, { body, url });
      } catch (error) {
        const status = error instanceof Error && "statusCode" in error && typeof error.statusCode === "number"
          ? error.statusCode : undefined;
        log("Market settlement push failed", { marketId: notice.marketId, status });
        if (status === 404 || status === 410) {
          try {
            engine.removeExpiredResultPush(userId, subscription);
          } catch {
            log("Expired phone subscription could not be removed", { marketId: notice.marketId });
          }
        }
      }
    })]);
  }

  function notifyReviewers(recipients: readonly string[], text: string, failure: string) {
    return notifyPlayers(new Map(recipients.map(userId => [userId, text])), failure);
  }

  function remindCreator(actorId: string, question: string) {
    const text = `Remember to block anyone from betting who can change the result of ${escapeSlack(question)}. You can edit Who can't bet on the market page.`;
    void notifyPlayers(new Map([[actorId, text]]), "Creator reminder DM failed");
  }

  async function report(actorId: string, marketId: string) {
    const market = engine.act(actorId, { kind: "market", marketId });
    const text = `Market reported by <@${actorId}>: ${escapeSlack(market.question)}\nCreated by <@${market.creatorId}> · ${market.id}`;
    return await notifyReviewers(engine.adminIds(), text, "Market report delivery failed") ? "Reported." : "Report delivery incomplete.";
  }

  async function notifyTradeUndo({ startAt, endAt }: TradeWindow, question: string, changes: ReadonlyMap<string, number>) {
    const intro = `An admin or moderator undid your trades on ${escapeSlack(question)} from ${tradeUndoTime(startAt)} to ${tradeUndoTime(endAt)} ET.`;
    const messages = new Map(Array.from(changes, ([userId, delta]) => [
      userId, `${intro} Your balance changed by ${signed.format(delta)}; bet again if you like.`,
    ]));
    await notifyPlayers(messages, "Trade undo DM failed");
  }

  async function notifySettleNowRefund(eventAt: string, question: string, changes: ReadonlyMap<string, number>) {
    const intro = `${escapeSlack(question)} was settled as of ${tradeUndoTime(eventAt)} ET. Your trades at or after that time were undone.`;
    await notifyPlayers(new Map(Array.from(changes, ([userId, delta]) => [
      userId, `${intro} Trade reversal: ${signed.format(delta)} credits.`,
    ])), "Settlement refund DM failed");
  }

  async function notifyTeamingFlag(notice: TeamingNotice, question: string) {
    const { flag } = notice;
    const market = `“${escapeSlack(question)}”`;
    let text: string;
    if (notice.kind === "flag") {
      const minutes = Math.max(1, Math.ceil((Date.parse(flag.at) - Date.parse(flag.boughtAt)) / 60_000));
      const trades = notice.activity.map(({ userId, trade, shares, side, credits }) =>
        `<@${userId}> (${trade === "sell" ? "sold " : ""}${shares} ${escapeSlack(side)} for ${credits})`);
      text = `Possible teaming on ${market}: <@${flag.sellerId}> lost ${flag.loss} buying and selling ${escapeSlack(flag.side)} within ${minutes} minute${minutes === 1 ? "" : "s"}. Traded in between: ${trades.join(", ")}.`;
    } else {
      const [{ userId, received, paid }] = flag.counterparties;
      text = `Teaming update on ${market}: <@${userId}> cashed out ${received} for ${paid} paid.`;
    }
    const recipients = flag.reviewerIds ?? [...engine.adminIds(), ...engine.moderatorIds()];
    await notifyReviewers(recipients, text, "Teaming flag delivery failed");
  }

  async function press(input: Interaction & { actionId: string; value: string; triggerId: string; ack: () => Promise<void>; respond: Respond }) {
    const { actorId, interactionId, channel, actionId, value, ack, triggerId } = input;
    const respond: Respond = (content) => sendReply(() => input.respond(content));
    const reply = (content: Reply) => respond({ response_type: "ephemeral", replace_original: false, ...content });
    await ack();
    try {
      const opensForm = ["market_buy", "market_sell", "market_exclude", "market_resolve_choice", "market_delete"].includes(actionId);
      const moderatorAction = moderatorActions.has(actionId) && isModerator(actorId);
      if (!moderatorAction && !await admitted(actorId, reply, opensForm)) return;
      switch (actionId) {
        case "market_delete":
          if (!isAdmin(actorId)) throw new Error("Admin access required");
          engine.readMarket(value);
          await client.views.open({ trigger_id: triggerId, view: deleteModal(value) });
          return;
        case "market_exclude": {
          const market = engine.readMarket(value);
          assertCanEditExclusions(actorId, isAdmin(actorId) || isModerator(actorId), market);
          await client.views.open({ trigger_id: triggerId, view: excludeModal(market) });
          return;
        }
        case "market_buy":
        case "market_sell":
          await client.views.open({
            trigger_id: triggerId, view: tradeModal(actionId === "market_buy" ? "buy" : "sell", engine.readMarket(value), channel),
          });
          return;
        case "market_resolve_choice": {
          assertSlackSettlement(value);
          const market = engine.checkResolve(actorId, value);
          if (!market.choices) throw new Error("Market is unavailable for resolution");
          await client.views.open({ trigger_id: triggerId, view: resolveModal(value, market.choices) });
          return;
        }
        case "market_confirm": {
          const result = engine.act(actorId, { kind: "confirm", quoteId: value }, interactionId);
          const marketId = result.quote.marketId;
          if (result.kind === "requoted") {
            const market = engine.act(actorId, { kind: "market", marketId });
            await respond({ response_type: "ephemeral", replace_original: true, ...quoteMessage(market, result.quote, true) });
            return;
          }
          const { quote } = result;
          const gross = `Filled ${quote.shares} ${escapeSlack(quote.side)} shares · ${tradeTotal(quote)} credits.`;
          const text = [gross, ...tradeReceiptLines(quote)].join("\n");
          await Promise.all([
            syncPost(actorId, marketId),
            respond({ response_type: "ephemeral", replace_original: true, text }),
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
      if (action.kind === "resolve" || action.kind === "void") assertSlackSettlement(value);
      engine.act(actorId, action, interactionId);
      await Promise.all([syncPost(actorId, value), reply({ text: "Market updated." })]);
    } catch (error) {
      await reply({ text: escapeSlack(message(error)) });
    }
  }

  function siteTrade(actorId: string, requestId: string, digest: string, action: SiteTrade) {
    const outcome = engine.siteTrade(actorId, requestId, digest, action);
    if (outcome.status === 200 && !outcome.replayed && outcome.body.kind === "filled") {
      syncPost(actorId, outcome.body.quote.marketId).catch((error: unknown) => log("Market post update failed", error));
    }
    return outcome;
  }

  async function siteBankrupt(actorId: string, requestId: string, digest: string) {
    const interactionId = `site:bankrupt:${requestId}`;
    const prior = engine.readSiteManage(actorId, interactionId, digest);
    if (prior?.conflict) return { conflict: true } as const;
    let player;
    try {
      player = engine.act(actorId, { kind: "bankrupt" }, interactionId, digest);
    } catch (error) {
      if (!(error instanceof Error) || Object.getPrototypeOf(error) !== Error.prototype) throw error;
      return error.message;
    }
    const announcement = prior ? undefined : announceBankruptcy(actorId, player.bankruptcyCount);
    if (!prior) void sendBankruptcyNotice(actorId, player);
    const announcementFailed = prior?.announcementFailed ?? !await announcement;
    if (!prior && announcementFailed) engine.recordSiteAnnouncementFailure(interactionId);
    return { kind: "updated" as const, balance: player.balance, announcementFailed, revision: engine.readBalance(actorId).revision };
  }

  function siteShop(actorId: string, requestId: string, digest: string, action: ShopAction) {
    try {
      if (action.kind === "shopBuy") {
        return { kind: "purchased" as const, ...engine.act(actorId, action, `site:shopBuy:${requestId}`, digest) };
      }
      engine.act(actorId, action);
      return { kind: "equipped" as const };
    } catch (error) {
      if (error instanceof ShopRequestConflict) return { conflict: true } as const;
      if (error instanceof ShopPriceChanged) return { kind: "priceChanged" as const, price: error.price, text: error.message };
      if (!(error instanceof Error) || Object.getPrototypeOf(error) !== Error.prototype) throw error;
      return error.message;
    }
  }

  async function siteManage(actorId: string, requestId: string, digest: string, action: SiteManage) {
    const interactionId = `site:manage:${requestId}`;
    const updated = (announcementFailed: boolean) =>
      ({ kind: "updated" as const, announcementFailed, revision: engine.readBalance(actorId).revision });
    if (!("marketId" in action)) {
      try {
        if (action.kind === "setFeatureFlag") {
          if (!isAdmin(actorId)) return "Admin access required.";
          const prior = engine.readSiteManage(actorId, interactionId, digest);
          if (prior?.conflict) return { conflict: true } as const;
          if (!prior) engine.act(actorId, { ...action, source: "site" }, interactionId, digest);
          return updated(false);
        }
        if (action.kind === "setResultDms" || action.kind === "setResultPush") {
          if (action.kind === "setResultPush" && action.keys && (!sendResultPush || !siteOrigin)) return "Device notifications unavailable.";
          const prior = engine.readSiteManage(actorId, interactionId, digest);
          if (prior?.conflict) return { conflict: true } as const;
          if (!prior) engine.act(actorId, action, interactionId, digest);
          return updated(false);
        }
        if (action.kind === "createEvent" || action.kind === "updateEvent") {
          const prior = engine.readSiteManage(actorId, interactionId, digest);
          if (prior?.conflict) return { conflict: true } as const;
          const event = engine.act(actorId, action, interactionId, digest);
          return action.kind === "createEvent"
            ? { kind: "eventCreated" as const, eventId: event.id, revision: engine.readBalance(actorId).revision }
            : updated(false);
        }
        const target = action.kind === "setAdmin" && action.enabled && isAdmin(actorId)
          ? await membership.checkMember(action.userId) : undefined;
        if (target === "unavailable") return "Couldn't check channel membership.";
        return engine.sitePlayerAdmin(actorId, interactionId, digest, action, target === "member") ?? updated(false);
      } catch (error) {
        if (!(error instanceof Error) || Object.getPrototypeOf(error) !== Error.prototype) throw error;
        return error.message;
      }
    }
    if (action.kind === "settleNow" && !isAdmin(actorId) && !isModerator(actorId)) return "Admin or moderator access required.";
    const prior = engine.readSiteManage(actorId, interactionId, digest);
    if (prior) return prior.conflict ? { conflict: true } as const : updated(prior.announcementFailed);
    try {
      const { marketId } = action;
      if (action.kind === "editMarket") {
        engine.act(actorId, { ...action, closeAt: action.closeAt ?? undefined,
          decideAt: action.decideAt ?? undefined, source: "site" }, interactionId, digest);
      } else if (action.kind === "reopenMarket" || action.kind === "clearCreatorBetLock" || action.kind === "deleteMarket") {
        engine.act(actorId, { ...action, source: "site" }, interactionId, digest);
      } else if (action.kind !== "close") {
        engine.act(actorId, action, interactionId, digest);
      } else if ((isAdmin(actorId) || isModerator(actorId)) && engine.readMarket(marketId).creatorId !== actorId) {
        engine.act(actorId, { kind: "close", marketId, reason: action.reason, source: "site" }, interactionId, digest);
      } else {
        engine.act(actorId, { kind: "close", marketId }, interactionId, digest);
      }
    } catch (error) {
      if (!(error instanceof Error) || Object.getPrototypeOf(error) !== Error.prototype) throw error;
      return error.message;
    }
    if (action.kind === "setMarketNote" || action.kind === "setMarketEvent") return updated(false);
    const announcementFailed = !await writeMarketPost(actorId, action.marketId, { existingOnly: action.kind === "settleNow" });
    if (announcementFailed) engine.recordSiteAnnouncementFailure(interactionId);
    return updated(announcementFailed);
  }

  async function siteCreate(actorId: string, requestId: string, digest: string, action: Extract<Action, { kind: "create" }>) {
    const interactionId = `site:create:${requestId}`;
    const created = (marketId: string, announcementFailed: boolean) =>
      ({ kind: "created" as const, marketId, announcementFailed, revision: engine.readBalance(actorId).revision });
    const prior = engine.readSiteCreate(actorId, interactionId, digest);
    if (prior) {
      if (prior.conflict) return { conflict: true } as const;
      return created(prior.result.id, prior.announcementFailed ?? !engine.readMarket(prior.result.id, true).post);
    }
    if (inFlightCreates.has(actorId)) return "Still checking your last market.";
    inFlightCreates.set(actorId, interactionId);
    try {
      let result: MarketView | string;
      try {
        engine.checkCreate(actorId, action, interactionId);
        result = await moderateAndCreate(actorId, interactionId, action, digest);
      } catch (error) {
        if (!(error instanceof Error) || Object.getPrototypeOf(error) !== Error.prototype) throw error;
        result = message(error);
      }
      if (typeof result === "string") return result;
      remindCreator(actorId, result.question);
      const announcementFailed = !await writeMarketPost(actorId, result.id);
      if (announcementFailed) engine.recordSiteAnnouncementFailure(interactionId);
      return created(result.id, announcementFailed);
    } finally {
      inFlightCreates.delete(actorId);
    }
  }

  async function createDailyMarket(actorId: string, interactionId: string, action: Extract<Action, { kind: "create" }>) {
    const prior = engine.readCreateOutcome(actorId, interactionId, interactionId);
    if (prior) return "already handled";
    const result = await moderateAndCreate(actorId, interactionId, action);
    if (typeof result === "string") return result;
    await syncPost(actorId, result.id, undefined, true);
  }

  return { createDailyMarket, command, notifyTradeUndo, notifySettleNowRefund, notifyTeamingFlag, notifyMarketDependents, notifyMarketSettlement, refreshTitlePosts, siteCreate, siteBankrupt, siteShop, siteManage, siteTrade, submitCreate, submitExclude, submitTrade, submitResolve, submitDelete, press, syncPost,
    startLeaguePodiums, stopLeaguePodiums, publishLeaguePodiums, waitForLeaguePodiums: () => podiumDelivery,
    checkMember: membership.checkMember, verifyMembership: membership.verify, isActiveMember: membership.isActiveMember };
}
