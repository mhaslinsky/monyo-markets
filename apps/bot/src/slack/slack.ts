import { mkdirSync, mkdtempSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { App, webApi } from "@slack/bolt";
import type { BlockButtonAction, ViewSubmitAction } from "@slack/bolt";
import { actionConfig, startActionListener } from "../actions/index.ts";
import { dailyMarketConfig, dailyMarketJob, dailyPickLog } from "../daily-market/index.ts";
import { localDirectory, publishDirectory } from "../directory/index.ts";
import { openEngine } from "../engine/index.ts";
import type { EngineOptions } from "../engine/index.ts";
import { modelHelperConfig } from "../model-helper.ts";
import { startDailyJob } from "./daily-job-startup.ts";
import { marketOddsCheck } from "./market-odds.ts";
import { marketHandlers } from "./slack-market.ts";
import { dailyPickAction, dailyPickDone, dailyPickMessage } from "./slack-views.ts";
import type { SlackMarketOptions } from "./slack-market.ts";
import { slackOutbox } from "./slack-outbox.ts";
import { tasteJudge } from "./taste-judge.ts";
import { tasteVerdictLog } from "./taste-verdict-log.ts";
import { isAdminId } from "@monyo-markets/contract";
import { resultPushSender } from "./result-push.ts";

export function slackConfig(env: NodeJS.ProcessEnv) {
  function required(name: string) {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is required`);
    return value;
  }
  const mode = env.SLACK_MODE ?? "on";
  if (mode !== "on" && mode !== "off") throw new Error("SLACK_MODE must be on or off");
  const slackOff = mode === "off";
  const token = slackOff ? undefined : required("SLACK_BOT_TOKEN");
  const userToken = slackOff ? undefined : env.SLACK_USER_TOKEN?.trim() || undefined;
  if (userToken && (!userToken.startsWith("xoxp-") || /\s/.test(userToken))) {
    throw new Error("SLACK_USER_TOKEN must start with xoxp-");
  }
  const appToken = slackOff ? undefined : required("SLACK_APP_TOKEN");
  const marketChannel = required("MARKET_CHANNEL_ID");
  const entries = required("ADMIN_USER_IDS").split(/[\s,]+/).filter(Boolean);
  if (!entries.length) throw new Error("ADMIN_USER_IDS is required");
  const invalidIndex = entries.findIndex((id) => !isAdminId(id));
  if (invalidIndex !== -1) throw new Error(`Invalid ADMIN_USER_IDS entry at position ${invalidIndex + 1}`);
  const adminIds = [...new Set(entries)];
  const siteOrigin = env.SITE_ORIGIN?.trim();
  if (siteOrigin !== undefined) {
    const url = URL.parse(siteOrigin);
    if (url?.protocol !== "https:" || url.origin !== siteOrigin) throw new Error("SITE_ORIGIN must be an HTTPS origin");
  }
  const dataDir = required("DATA_DIR");
  try {
    mkdirSync(dataDir, { recursive: true });
    rmdirSync(mkdtempSync(join(dataDir, ".slack-write-")));
  } catch (cause) {
    throw new Error(`DATA_DIR is not writable: ${dataDir}`, { cause });
  }
  return { slackOff, token, userToken, appToken, marketChannel, adminIds, dataDir, siteOrigin, sendResultPush: resultPushSender(env),
    liquidApiKey: env.LIQUID_API_KEY?.trim(), modelHelper: modelHelperConfig(env) };
}

export function openSlackMarket(options: EngineOptions, slack: SlackMarketOptions) {
  const engine = openEngine({
    ...options, isActiveMember: (id) => handlers.isActiveMember(id),
    onTradeUndo: (window, question, changes) => handlers.notifyTradeUndo(window, question, changes),
    onSettleNowRefund: (eventAt, question, changes) => handlers.notifySettleNowRefund(eventAt, question, changes),
    onTeamingFlag: (notice, question) => handlers.notifyTeamingFlag(notice, question),
    onMarketDependents: (notice) => handlers.notifyMarketDependents(notice),
    onMarketSettlement: (notice) => handlers.notifyMarketSettlement(notice),
    onLeagueFinal: "localMember" in slack ? undefined : () => handlers.publishLeaguePodiums(),
    onPublicTitlesChanged: (actorId, playerId) => handlers.refreshTitlePosts(actorId, playerId),
  });
  const handlers = marketHandlers({ ...slack, engine, recordVerdict: tasteVerdictLog(options.dataDir, options.now, slack.log) });
  return { engine, handlers };
}

const membershipOptions = { rejectRateLimitedCalls: true, retryConfig: { retries: 0 } };
const dailyClientOptions = { ...membershipOptions, timeout: 15_000 };

const podiumFetch: typeof fetch = async (url, options) => {
  const response = await fetch(url, options);
  // Without Retry-After, the Slack client throws an error that drops the HTTP status.
  if (response.status === 429 && Number.isNaN(Number.parseInt(response.headers.get("retry-after") ?? "", 10))) {
    await response.body?.cancel().catch(() => {});
    throw new webApi.WebAPIHTTPError(429, response.statusText, Object.fromEntries(response.headers));
  }
  return response;
};

function configuredMarketOptions(config: ReturnType<typeof slackConfig>, monotonicNow: () => number) {
  return {
    marketChannel: config.marketChannel, siteOrigin: config.siteOrigin, sendResultPush: config.sendResultPush, monotonicNow,
    checkMarketOdds: marketOddsCheck(config.modelHelper, console.info),
    judge: tasteJudge({ apiKey: config.liquidApiKey, monotonicNow }),
    log: (message: string, error: unknown) => console.error(message, error),
  };
}

export function openOfflineSlackMarket(config: ReturnType<typeof slackConfig>, now: () => number, monotonicNow: () => number) {
  const options = configuredMarketOptions(config, monotonicNow);
  const directory = localDirectory(config.dataDir, config.marketChannel, now, options.log);
  const client = slackOutbox(config.dataDir, now);
  const market = openSlackMarket({ dataDir: config.dataDir, adminIds: config.adminIds, now }, {
    ...options, client, createViews: client.views, listUsers: directory.listUsers, localMember: directory.checkMember,
  });
  return { ...market, publishLocalDirectory: directory.publish, resolveDailyJob: undefined, pickDailyMarket: undefined };
}

export function openConfiguredSlackMarket(
  config: ReturnType<typeof slackConfig>,
  daily: ReturnType<typeof dailyMarketConfig>,
  client: webApi.WebClient,
  now: () => number,
  monotonicNow: () => number,
) {
  const membershipClient = new webApi.WebClient(config.token, membershipOptions);
  const interactionClient = new webApi.WebClient(config.token, { ...membershipOptions, timeout: 5_000 });
  const podiumClient = new webApi.WebClient(config.token, { ...membershipOptions, timeout: 5_000, fetch: podiumFetch });
  const titleRefreshClient = new webApi.WebClient(config.token, { ...membershipOptions, timeout: 5_000 });
  const dailyClient = daily && new webApi.WebClient(config.token, dailyClientOptions);
  const userClient = daily && config.userToken
    ? new webApi.WebClient(config.userToken, dailyClientOptions)
    : undefined;
  const { engine, handlers } = openSlackMarket({ dataDir: config.dataDir, adminIds: config.adminIds, now }, {
    ...configuredMarketOptions(config, monotonicNow), client, dailyChat: dailyClient?.chat,
    podiumChat: podiumClient.chat,
    titleRefreshChat: titleRefreshClient.chat,
    listUsers: interactionClient.users.list,
    createViews: interactionClient.views,
    membershipClient: membershipClient.conversations,
    websiteMembershipClient: (signal) => new webApi.WebClient(config.token, {
      ...membershipOptions, fetch: (url, options) => fetch(url, { ...options, signal }),
    }).conversations,
  });
  let dailyJob: ReturnType<typeof dailyMarketJob> | undefined;
  const resolveDailyJob = daily && dailyClient ? async (signal?: AbortSignal) => {
    const identity = await dailyClient.auth.test();
    if (signal?.aborted) return;
    if (!identity.ok || !identity.user_id?.trim()) throw new Error("Slack did not return the bot user ID");
    const botUserId = identity.user_id.trim();
    engine.setBotUserId(botUserId);
    dailyJob = dailyMarketJob({
      mode: daily.mode, hour: daily.hour, botUserId, botTeamId: identity.team_id?.trim(), marketChannel: config.marketChannel,
      client: dailyClient, userClient, now, state: engine.dailyMarketState, save: engine.saveDailyMarket,
      openQuestions: engine.unsettledMarketQuestions, ask: daily.model.complete, create: handlers.createDailyMarket,
      newsKey: daily.newsKey,
      pickerId: daily.pickerId,
      offer: async (pickerId, date, candidates) => {
        const { channel } = await dailyClient.conversations.open({ users: pickerId });
        if (!channel?.id) throw new Error("Slack did not return a DM channel");
        const post = await dailyClient.chat.postMessage({ channel: channel.id, ...dailyPickMessage(date, candidates) });
        return post.ok && post.channel && post.ts ? { channel: post.channel, ts: post.ts } : undefined;
      },
      markOffer: async ({ channel, ts }, outcome) => {
        if (channel && ts) await dailyClient.chat.update({ channel, ts, ...dailyPickDone(outcome) });
      },
      record: dailyPickLog(config.dataDir, now, (message, error) => console.error(message, error)),
      log: console.info,
    });
    return dailyJob;
  } : undefined;
  const pickDailyMarket = (actorId: string, value: string) => dailyJob?.pick(actorId, value);
  return { engine, handlers, publishLocalDirectory: undefined, resolveDailyJob, pickDailyMarket };
}

function registerSlackHandlers(app: App, handlers: ReturnType<typeof marketHandlers>, marketChannel: string) {
  app.command("/market", ({ command, ack, respond }) => handlers.command({
    actorId: command.user_id, channel: command.channel_id, text: command.text,
    interactionId: command.trigger_id, ack, respond,
  }));
  app.action<BlockButtonAction>("market_settle_now_site", ({ ack }) => ack());
  app.action<BlockButtonAction>(/^market_(buy|sell|confirm|report|page_prev|page_next|close|void|resolve_yes|resolve_no|resolve_choice|exclude|delete)$/,
    ({ body, action, ack, respond }) => handlers.press({
      actorId: body.user.id, channel: body.channel?.id ?? marketChannel, actionId: action.action_id,
      interactionId: `${body.user.id}:${action.action_ts}`, triggerId: body.trigger_id, value: action.value ?? "", ack, respond,
    }));
  app.view<ViewSubmitAction>("market_create", ({ body, view, ack }) => handlers.submitCreate({
    actorId: body.user.id, interactionId: view.id, view, ack,
  }));
  app.view<ViewSubmitAction>("market_trade", ({ body, view, ack }) => handlers.submitTrade({
    actorId: body.user.id, interactionId: view.id, view, ack,
  }));
  app.view<ViewSubmitAction>("market_exclude", ({ body, view, ack }) => handlers.submitExclude({
    actorId: body.user.id, interactionId: view.id, view, ack,
  }));
  app.view<ViewSubmitAction>("market_resolve", ({ body, view, ack }) => handlers.submitResolve({
    actorId: body.user.id, interactionId: view.id, view, ack,
  }));
  app.view<ViewSubmitAction>("market_delete", ({ body, view, ack }) => handlers.submitDelete({
    actorId: body.user.id, interactionId: view.id, view, ack,
  }));
}

export async function startSlack(env = process.env, now = Date.now, monotonicNow = () => performance.now()) {
  const actions = actionConfig(env);
  const config = slackConfig(env);
  const daily = dailyMarketConfig(env, config.modelHelper);
  const app = config.slackOff ? undefined
    : new App({ token: config.token, appToken: config.appToken, socketMode: true, deferInitialization: true });
  const { engine, handlers, publishLocalDirectory, resolveDailyJob, pickDailyMarket } = app
    ? openConfiguredSlackMarket(config, daily, app.client, now, monotonicNow)
    : openOfflineSlackMarket(config, now, monotonicNow);
  if (app) registerSlackHandlers(app, handlers, config.marketChannel);
  if (app && pickDailyMarket) {
    app.action<BlockButtonAction>(dailyPickAction, async ({ body, action, ack }) => {
      await ack();
      await pickDailyMarket(body.user.id, action.value ?? "");
    });
  }
  let directory: ReturnType<typeof publishDirectory> | undefined;
  let listener: Awaited<ReturnType<typeof startActionListener>> | undefined;
  let economyTimer: ReturnType<typeof setInterval> | undefined;
  let dailyStartup: ReturnType<typeof startDailyJob> | undefined;
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    const podiums = handlers.stopLeaguePodiums();
    function disposeAndExit(code?: number) {
      try {
        engine[Symbol.dispose]();
      } catch (error) {
        console.error("Engine shutdown failed", error);
        code = 1;
      }
      process.exit(code);
    }
    const fallback = setTimeout(() => {
      console.error("Slack shutdown timed out");
      disposeAndExit(1);
    }, 5000);
    try {
      clearInterval(economyTimer);
      directory?.stop();
      await Promise.all([dailyStartup?.stop(), listener?.[Symbol.asyncDispose](), app?.stop()]);
    } catch (error) {
      console.error("Slack shutdown failed", error);
      process.exitCode = 1;
    } finally {
      try { await podiums; } finally {
        clearTimeout(fallback);
        disposeAndExit();
      }
    }
  }
  const finalizeLeagues = () => {
    try {
      engine.saveFinalLeagues();
    } catch (error) {
      console.error("League finalization failed", error);
    }
  };
  try {
    finalizeLeagues();
    const stateAdmins = engine.adminIds();
    if (stateAdmins.length !== config.adminIds.length || config.adminIds.some((id) => !stateAdmins.includes(id))) {
      console.warn("Admin IDs differ between ADMIN_USER_IDS and state", { env: config.adminIds, state: stateAdmins });
    }
    if (app) {
      await app.init().catch((cause: unknown) => {
        const detail = cause instanceof Error ? cause.message : String(cause);
        throw new Error(`Slack initialization failed: ${detail}`, { cause });
      });
    } else {
      console.info("Slack off: messages go to the outbox");
    }
    await handlers.verifyMembership();
    if (actions) {
      listener = await startActionListener(actions, {
        now, startedAt: Math.ceil(performance.timeOrigin),
        checkMember: handlers.checkMember, readBalance: engine.readBalance, trade: handlers.siteTrade, create: handlers.siteCreate, manage: handlers.siteManage,
        bankrupt: handlers.siteBankrupt,
        shop: handlers.siteShop,
        acknowledgeNotes: engine.acknowledgeNotes,
      }).catch((error: unknown) => {
        console.error(app ? "Action listener unavailable. Slack will start." : "Action listener unavailable.", error);
        return undefined;
      });
    } else {
      console.info("Action listener disabled");
    }
    directory = publishLocalDirectory ? publishLocalDirectory() : publishDirectory({
      dataDir: config.dataDir, marketChannel: config.marketChannel, now, monotonicNow,
      playerIds: () => engine.playerIds(),
      client: (signal) => {
        const client = new webApi.WebClient(config.token, {
          ...membershipOptions,
          fetch: (url, options) => fetch(url, { ...options, signal }),
        });
        return { members: client.conversations.members, info: client.users.info };
      },
      log: (message, error) => console.error(message, error),
    });
    await directory.initial;
    await app?.start();
    if (engine.repricedParlayIds.length) {
      await handlers.notifyMarketDependents({
        actorId: config.adminIds[0],
        changes: engine.repricedParlayIds.map(marketId => ({ marketId, kind: "refresh" })),
      });
    }
    const economyTick = () => {
      try {
        engine.logEconomyWeek(console.info);
      } catch (error) {
        console.error("Economy summary failed", error);
      }
    };
    economyTick();
    if (app) await handlers.startLeaguePodiums();
    economyTimer = setInterval(() => {
      finalizeLeagues();
      void handlers.publishLeaguePodiums();
      economyTick();
    }, 60_000);
    if (app) economyTimer.unref();
    if (resolveDailyJob) dailyStartup = startDailyJob(resolveDailyJob);
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  } catch (error) {
    directory?.stop();
    const podiums = handlers.stopLeaguePodiums();
    try {
      await listener?.[Symbol.asyncDispose]();
    } finally {
      try { await podiums; } finally { engine[Symbol.dispose](); }
    }
    throw error;
  }
}

if (import.meta.main) {
  await startSlack().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
