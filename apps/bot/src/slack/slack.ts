import { mkdirSync, mkdtempSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { App, webApi } from "@slack/bolt";
import type { BlockButtonAction, ViewSubmitAction } from "@slack/bolt";
import { actionConfig, startActionListener } from "../actions/index.ts";
import { publishDirectory } from "../directory/index.ts";
import { openEngine } from "../engine/index.ts";
import type { EngineOptions } from "../engine/index.ts";
import { marketHandlers } from "./slack-market.ts";
import { tasteJudge } from "./taste-judge.ts";
import { tasteVerdictLog } from "./taste-verdict-log.ts";
import { isAdminId } from "@monyo-markets/contract";

export function slackConfig(env: NodeJS.ProcessEnv) {
  function required(name: string) {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is required`);
    return value;
  }
  const token = required("SLACK_BOT_TOKEN");
  const appToken = required("SLACK_APP_TOKEN");
  const marketChannel = required("MARKET_CHANNEL_ID");
  const entries = required("ADMIN_USER_IDS").split(/[\s,]+/).filter(Boolean);
  if (!entries.length) throw new Error("ADMIN_USER_IDS is required");
  const invalidIndex = entries.findIndex((id) => !isAdminId(id));
  if (invalidIndex !== -1) throw new Error(`Invalid ADMIN_USER_IDS entry at position ${invalidIndex + 1}`);
  const adminIds = [...new Set(entries)];
  const dataDir = required("DATA_DIR");
  try {
    mkdirSync(dataDir, { recursive: true });
    rmdirSync(mkdtempSync(join(dataDir, ".slack-write-")));
  } catch (cause) {
    throw new Error(`DATA_DIR is not writable: ${dataDir}`, { cause });
  }
  return { token, appToken, marketChannel, adminIds, dataDir, liquidApiKey: env.LIQUID_API_KEY?.trim() };
}

export function openSlackMarket(options: EngineOptions, slack: Omit<Parameters<typeof marketHandlers>[0], "engine" | "recordVerdict">) {
  const engine = openEngine({ ...options, isActiveMember: (id) => handlers.isActiveMember(id) });
  const handlers = marketHandlers({ ...slack, engine, recordVerdict: tasteVerdictLog(options.dataDir, options.now, slack.log) });
  return { engine, handlers };
}

export async function startSlack(env = process.env, now = Date.now, monotonicNow = () => performance.now()) {
  const actions = actionConfig(env);
  const { liquidApiKey, ...config } = slackConfig(env);
  const app = new App({ token: config.token, appToken: config.appToken, socketMode: true, deferInitialization: true });
  const membershipOptions = { rejectRateLimitedCalls: true, retryConfig: { retries: 0 } };
  const membershipClient = new webApi.WebClient(config.token, membershipOptions);
  const { engine, handlers } = openSlackMarket({ dataDir: config.dataDir, adminIds: config.adminIds, now }, {
    marketChannel: config.marketChannel, monotonicNow, client: app.client,
    createViews: new webApi.WebClient(config.token, { ...membershipOptions, timeout: 5_000 }).views,
    judge: tasteJudge({ apiKey: liquidApiKey, monotonicNow }),
    membershipClient: membershipClient.conversations,
    websiteMembershipClient: (signal) => new webApi.WebClient(config.token, {
      ...membershipOptions, fetch: (url, options) => fetch(url, { ...options, signal }),
    }).conversations,
    log: (message, error) => console.error(message, error),
  });
  app.command("/market", ({ command, ack, respond }) => handlers.command({
    actorId: command.user_id, channel: command.channel_id, text: command.text,
    interactionId: command.trigger_id, ack, respond,
  }));
  app.action<BlockButtonAction>(/^market_(buy|sell|confirm|report|page_prev|page_next|close|void|resolve_yes|resolve_no|resolve_choice|exclude)$/,
    ({ body, action, ack, respond }) => handlers.press({
      actorId: body.user.id, channel: body.channel?.id ?? config.marketChannel, actionId: action.action_id,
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
  let directory: ReturnType<typeof publishDirectory> | undefined;
  let listener: Awaited<ReturnType<typeof startActionListener>> | undefined;
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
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
      directory?.stop();
      await Promise.all([listener?.[Symbol.asyncDispose](), app.stop()]);
    } catch (error) {
      console.error("Slack shutdown failed", error);
      process.exitCode = 1;
    } finally {
      clearTimeout(fallback);
      disposeAndExit();
    }
  }
  try {
    const stateAdmins = engine.adminIds();
    if (stateAdmins.length !== config.adminIds.length || config.adminIds.some((id) => !stateAdmins.includes(id))) {
      console.warn("Admin IDs differ between ADMIN_USER_IDS and state", { env: config.adminIds, state: stateAdmins });
    }
    await app.init().catch((cause: unknown) => {
      const detail = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`Slack initialization failed: ${detail}`, { cause });
    });
    await handlers.verifyMembership();
    if (actions) {
      listener = await startActionListener(actions, {
        now, startedAt: Math.ceil(performance.timeOrigin),
        checkMember: handlers.checkMember, readBalance: engine.readBalance, trade: handlers.siteTrade,
      }).catch((error: unknown) => {
        console.error("Action listener unavailable. Slack will start.", error);
        return undefined;
      });
    } else {
      console.info("Action listener disabled");
    }
    directory = publishDirectory({
      ...config, now, monotonicNow,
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
    await app.start();
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  } catch (error) {
    directory?.stop();
    try { await listener?.[Symbol.asyncDispose](); } finally { engine[Symbol.dispose](); }
    throw error;
  }
}

if (import.meta.main) {
  await startSlack().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
