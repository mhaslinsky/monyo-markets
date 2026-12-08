import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { dailyMarketJob } from "../src/daily-market/index.ts";
import type { ModelResult } from "@monyo-markets/contract";

const monday = Date.parse("2026-12-07T15:00:00Z");
const day = 86_400_000;
const valid = {
  question: "Will it snow?", criteria: "Official weather report", marketKind: "binary",
  closeAt: new Date(monday + 2 * day).toISOString(), decideAt: new Date(monday + 3 * day).toISOString(),
};

function setup() {
  let now = monday;
  let result: ModelResult = { kind: "ok", text: JSON.stringify(valid) };
  let state: ReturnType<Parameters<typeof dailyMarketJob>[0]["state"]> = { notedChannels: [] };
  const posts: string[] = [];
  const notes: string[] = [];
  const prompts: string[] = [];
  const history: string[] = [];
  const messages = [
    { type: "message", user: "UALICE", text: "snow <@U01234567> @alice W12345678", ts: String(monday / 1000) },
    { type: "message", user: "UALICE", text: "older", ts: String(monday / 1000 - 30) },
    { type: "message", user: "UBOT", text: "bot noise", ts: String(monday / 1000) },
    { type: "message", user: "UALICE", text: "thread reply", ts: String(monday / 1000), thread_ts: "1" },
    { type: "message", user: "UALICE", text: "old message", ts: String((monday - 2 * day) / 1000) },
  ];
  const newJob = (mode: "on" | "dry" = "on") => dailyMarketJob({
    mode, hour: 10, botUserId: "UBOT", marketChannel: "CMARKET", now: () => now,
    state: () => structuredClone(state), save: (next) => { state = structuredClone(next); },
    openQuestions: () => ["Already open?"], log: () => {},
    ask: async ({ prompt }) => { prompts.push(prompt); return result; },
    create: async (actor, id) => { posts.push(`${actor}/${id}`); return undefined; },
    client: {
      users: { conversations: async () => ({ ok: true, channels: [
        { id: "CPUBLIC", is_channel: true }, { id: "CMARKET", is_channel: true },
        { id: "CARCHIVED", is_channel: true, is_archived: true },
        { id: "CPRIVATE", is_channel: true, is_private: true }, { id: "DDIRECT", is_im: true },
      ] }) },
      conversations: { history: async ({ channel }) => { history.push(channel); return { ok: true, messages }; } },
      chat: { postMessage: async ({ channel }) => { notes.push(channel); return { ok: true, ts: "1" }; } },
    },
  });
  return { newJob, posts, notes, prompts, history, messages, setNow: (time: number) => { now = time; },
    reply: (response: ModelResult) => { result = response; } };
}

test("daily market runs once after the Eastern hour on weekdays", async () => {
  const game = setup();
  const job = game.newJob();
  game.setNow(monday - 2 * day);
  await job.tick();
  game.setNow(monday - 60_000);
  await job.tick();
  assert.deepEqual(game.history, []);
  game.setNow(monday);
  await job.tick();
  await job.tick();
  assert.deepEqual(game.posts, ["UBOT/daily-market:2026-12-07"]);
  game.setNow(monday + 5 * day);
  await job.tick();
  assert.equal(game.history.length, 1);
});

test("restarted daily job shares the posting date and channel notices", async () => {
  const game = setup();
  await game.newJob().tick();
  await game.newJob().tick(true);
  assert.equal(game.posts.length, 1);
  game.setNow(monday + day);
  game.reply({ kind: "limited" });
  await game.newJob().tick(true);
  assert.equal(game.history.length, 2);
  assert.deepEqual(game.notes, ["CPUBLIC"]);
});

test("daily prompt uses recent public human messages and redacts Slack identifiers", async () => {
  const game = setup();
  await game.newJob().tick();
  assert.deepEqual(game.history, ["CPUBLIC"]);
  const payload = JSON.parse(game.prompts[0]);
  assert.deepEqual(payload.openQuestions, ["Already open?"]);
  assert.equal(payload.recent, "snow [mention] [mention] [user]\nolder");
});

for (const [name, response] of [
  ["malformed", { kind: "ok", text: JSON.stringify({ ...valid, extra: true }) }],
  ["skip", { kind: "ok", text: '{"skip":true,"reason":"quiet day"}' }],
  ["limited", { kind: "limited" }],
  ["error", { kind: "error", reason: "upstream failure" }],
] satisfies [string, ModelResult][]) {
  test(`daily market skips the ${name} model reply`, async () => {
    const game = setup();
    game.reply(response);
    await game.newJob().tick();
    assert.equal(game.prompts.length, 1);
    assert.deepEqual(game.posts, []);
  });
}

test("daily prompt has a 30,000 character message budget", async () => {
  const game = setup();
  game.messages[0].text = "snow ".repeat(8_000);
  await game.newJob().tick();
  const { recent } = JSON.parse(game.prompts[0]);
  assert.equal(recent, "snow ".repeat(6_000));
});

test("dry mode sends the channel notice and leaves today's posting run available", async () => {
  const game = setup();
  await game.newJob("dry").tick(true);
  assert.deepEqual(game.posts, []);
  assert.deepEqual(game.notes, ["CPUBLIC"]);
  await game.newJob().tick(true);
  assert.equal(game.posts.length, 1);
  assert.deepEqual(game.notes, ["CPUBLIC"]);
});

test("run-once starts under Node with daily markets disabled", () => {
  const path = fileURLToPath(new URL("../src/daily-market/run-once.ts", import.meta.url));
  const result = spawnSync(process.execPath, [path], { env: { DAILY_MARKET: "off" }, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Daily markets are off/);
});
