import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { App, webApi } from "@slack/bolt";
import { createDirectoryMembership, signedAction } from "@monyo-markets/site-server";
import { startActionListener } from "../src/actions/index.ts";
import { openOfflineSlackMarket, slackConfig, startSlack } from "../src/slack/slack.ts";
import { emptyState, parseState } from "@monyo-markets/contract";

function offlineEnv(context: TestContext) {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-slack-off-"));
  context.after(() => rmSync(dataDir, { recursive: true, force: true }));
  return { DATA_DIR: dataDir, SLACK_MODE: "off", MARKET_CHANNEL_ID: "CMARKETS", ADMIN_USER_IDS: "UADMIN" };
}

test("Slack off starts without tokens and skips Socket Mode and the daily job", async context => {
  const env = offlineEnv(context);
  const info = context.mock.method(console, "info", () => {});
  const unexpected = () => assert.fail("Slack off must never call Slack");
  const api = context.mock.method(webApi.WebClient.prototype, "apiCall", unexpected);
  const socket = context.mock.method(App.prototype, "init", unexpected);
  context.mock.method(process, "exit", () => undefined as never);
  const leagueId = randomUUID(), startsAt = "2026-10-01T04:00:00.000Z", endsAt = "2026-10-31T04:00:00.000Z";
  const path = join(env.DATA_DIR, "state.json");
  writeFileSync(path, JSON.stringify({ ...emptyState(), events: { [leagueId]: { id: leagueId, kind: "league", name: "October",
    description: "", startsAt, endsAt, createdAt: startsAt, updatedAt: startsAt, createdBy: "UADMIN" } } }));
  await startSlack({ ...env, DAILY_MARKET: "on" }, () => Date.parse("2026-12-03T15:00:00Z"));
  const league = parseState(readFileSync(path)).events![leagueId];
  assert.deepEqual([league.snapshot?.rows, league.podium], [[], undefined]);
  const stop = process.listeners("SIGTERM").at(-1);
  assert.ok(stop);
  process.off("SIGTERM", stop);
  process.off("SIGINT", stop);
  await Reflect.apply(stop, undefined, []);
  assert.ok(info.mock.calls.some(({ arguments: [message] }) => message === "Slack off: messages go to the outbox"));
  assert.equal(api.mock.callCount() + socket.mock.callCount(), 0);
});

test("a signed site settlement writes result DMs and a market update to the Slack outbox", async context => {
  const env = offlineEnv(context);
  const now = () => Date.parse("2026-12-03T15:00:00Z");
  const { engine, handlers, publishLocalDirectory } = openOfflineSlackMarket(slackConfig(env), now, () => 0);
  context.after(() => engine[Symbol.dispose]());
  const path = join(env.DATA_DIR, "directory.json");
  assert.equal(await handlers.checkMember("UADMIN"), "absent");
  writeFileSync(path, "{");
  assert.equal(await handlers.checkMember("UADMIN"), "unavailable");
  writeFileSync(path, JSON.stringify({
    version: 1, updatedAt: new Date(0).toISOString(), channel: env.MARKET_CHANNEL_ID, memberIds: ["UADMIN", "UPLAYER"],
  }));
  const directory = publishLocalDirectory();
  context.after(directory.stop);
  await directory.initial;
  assert.equal(createDirectoryMembership(env.DATA_DIR, env.MARKET_CHANNEL_ID, now)("UPLAYER").status, 200);
  const { id: marketId } = engine.act("UADMIN", { kind: "create", question: "Will it rain?", criteria: "Official record",
    closeAt: now() + 60_000, decideAt: now() + 120_000 });
  const quote = engine.act("UPLAYER", { kind: "quote", marketId, trade: "buy", side: "YES", amount: 100 });
  engine.act("UPLAYER", { kind: "confirm", quoteId: quote.id });
  engine.act("UPLAYER", { kind: "setResultDms", enabled: true });
  engine.act("UADMIN", { kind: "post", marketId, channel: env.MARKET_CHANNEL_ID, ts: "1.000001" });
  engine.act("UADMIN", { kind: "close", marketId });
  const secret = "test".repeat(8);
  const listener = await startActionListener({ secret, port: 0, host: "127.0.0.1" }, {
    now, startedAt: now() - 5000, checkMember: handlers.checkMember, readBalance: engine.readBalance,
    trade: handlers.siteTrade, manage: handlers.siteManage,
  });
  context.after(() => listener[Symbol.asyncDispose]());
  const address = listener.address();
  assert.ok(address && typeof address !== "string");
  const send = signedAction({ secret, url: new URL(`http://127.0.0.1:${address.port}/action`) }, now);
  const action = { kind: "resolve", marketId, winner: "YES", requestId: randomUUID() };
  const result = await send({ ...action, actorId: "UADMIN" }, context.signal);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).announcementFailed, false);
  assert.equal(engine.readMarket(marketId).settlement?.status, "resolved");
  const lines = readFileSync(join(env.DATA_DIR, "slack-outbox.jsonl"), "utf8").trimEnd().split("\n")
    .map(line => JSON.parse(line));
  assert.deepEqual(lines.map(({ method }) => method).sort(), ["chat.postMessage", "chat.update", "conversations.open"]);
  const at = new Date(now()).toISOString();
  assert.deepEqual(lines.find(({ method }) => method === "conversations.open"), { at, method: "conversations.open", user: "UPLAYER", text: "" });
  assert.deepEqual(lines.find(({ method }) => method === "chat.postMessage"),
    { at, method: "chat.postMessage", channel: "DLOCALUPLAYER", text: `Will it rain? resolved YES. You won ${quote.shares} credits.` });
});
