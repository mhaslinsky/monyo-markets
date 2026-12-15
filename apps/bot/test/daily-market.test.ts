import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { webApi } from "@slack/bolt";
import { dailyMarketJob } from "../src/daily-market/index.ts";
import { openEngine } from "../src/engine/index.ts";
import { outageMarketSource, statusMarket } from "../src/daily-market/status-market.ts";
import { proposal } from "../src/daily-market/proposal.ts";
import { statusSource } from "../src/daily-market/status-sources.ts";
import { createModeration, creationPaused } from "../src/slack/create-moderation.ts";
import { dailyPickMessage } from "../src/slack/slack-views.ts";
import { emptyState, parseState } from "@monyo-markets/contract";
import type { ModelRequest, ModelResult } from "@monyo-markets/contract";
import type { PickLogEntry } from "../src/daily-market/pick-log.ts";
import type { OfferOutcome } from "../src/daily-market/job.ts";

const monday = Date.parse("2026-12-07T15:00:00Z");
const day = 86_400_000;
const valid = {
  question: "Will it snow?", criteria: "Official weather report", marketKind: "binary",
  countWindowStart: null,
  closeAt: new Date(monday + 2 * day).toISOString(), decideAt: new Date(monday + 3 * day).toISOString(),
  catalyst: { event: "Weather service forecast", date: new Date(monday + day).toISOString() }, category: "weather",
  estimatedPrior: { yes: 0.4, yesCase: "A front is due.", noCase: "It may stay warm." },
};

function setup({ second = false, questions = ["Already open?"] } = {}) {
  let now = monday;
  let result: ModelResult = { kind: "ok", text: JSON.stringify(valid) };
  let state: ReturnType<Parameters<typeof dailyMarketJob>[0]["state"]> = { notedChannels: ["CLEGACY"] };
  const posts: string[] = [];
  const postChannels: string[] = [];
  const chatClient = { chat: { postMessage: async ({ channel }: { channel: string }) => {
    postChannels.push(channel);
    return { ok: true, ts: "1" };
  } } };
  const requests: ModelRequest[] = [];
  const logs: string[] = [];
  const history: string[] = [];
  const messages = [
    { type: "message", user: "UALICE", text: "snow <@U01234567> @alice W12345678", ts: String(monday / 1000) },
    { type: "message", user: "UALICE", text: "older", ts: String(monday / 1000 - 30) },
    { type: "message", user: "UBOT", text: "bot noise", ts: String(monday / 1000) },
    { type: "message", user: "UALICE", text: "thread reply", ts: String(monday / 1000), thread_ts: "1" },
    { type: "message", user: "UALICE", text: "old message", ts: String((monday - 2 * day) / 1000) },
  ];
  const newJob = (mode: "on" | "dry" = "on", overrides: Partial<Parameters<typeof dailyMarketJob>[0]> = {}) => dailyMarketJob({
    mode, hour: 10, botUserId: "UBOT", marketChannel: "CMARKET", now: () => now,
    state: () => structuredClone(state), save: (next) => { state = structuredClone(next); },
    openQuestions: () => questions, log: (line) => logs.push(line),
    ask: async (request) => { requests.push(request); return result; },
    create: async (actor, id) => {
      posts.push(`${actor}/${id}`);
      await chatClient.chat.postMessage({ channel: "CMARKET" });
      return undefined;
    },
    client: {
      users: { conversations: async () => ({ ok: true, channels: [
        { id: "CPUBLIC", is_channel: true }, ...(second ? [{ id: "CSECOND", is_channel: true }] : []),
        { id: "CMARKET", is_channel: true },
        { id: "CARCHIVED", is_channel: true, is_archived: true },
        { id: "CPRIVATE", is_channel: true, is_private: true }, { id: "DDIRECT", is_im: true },
      ] }) },
      conversations: { history: async ({ channel, cursor }) => {
        history.push(cursor ? `${channel}:${cursor}` : channel);
        return { ok: !cursor, messages, response_metadata: { next_cursor: second && channel === "CPUBLIC" ? "next" : "" } };
      } },
      ...chatClient,
    }, ...overrides,
  });
  return { newJob, posts, postChannels, history, messages, requests, logs, state: () => state, setNow: (time: number) => { now = time; },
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

test("restarted daily job shares the posting date and preserves legacy state", async () => {
  const game = setup();
  await game.newJob().tick();
  await game.newJob().tick(true);
  assert.equal(game.posts.length, 1);
  game.setNow(monday + day);
  game.reply({ kind: "limited" });
  await game.newJob().tick(true);
  assert.equal(game.history.length, 2);
  assert.deepEqual(game.state().notedChannels, ["CLEGACY"]);
});

test("daily prompt uses recent public human messages and redacts Slack identifiers", async () => {
  const game = setup();
  game.setNow(monday + 30_000);
  await game.newJob().tick();
  assert.deepEqual(game.history, ["CPUBLIC"]);
  assert.equal(game.requests.length, 1);
  const payload = JSON.parse(game.requests[0].prompt);
  assert.deepEqual(payload.closeWindow, { earliest: "2026-12-08T16:00:00.000Z", latest: "2026-12-21T15:00:30.000Z" });
  assert.deepEqual(payload.openQuestions, ["Already open?"]);
  assert.equal(payload.recent, "snow [mention] [mention] [user]\nolder");
  assert.match(game.requests[0].system, /company itself decides.*return skip/i);
});

for (const recovers of [true, false]) {
  test(`daily market retries bad times and ${recovers ? "posts the correction" : "logs the retry's times"}`, async () => {
    const game = setup();
    const firstClose = new Date(monday + day - 30_000).toISOString();
    const retryClose = recovers ? valid.closeAt : new Date(monday + day - 60_000).toISOString();
    await game.newJob("on", { ask: async (request) => {
      game.requests.push(request);
      return { kind: "ok", text: JSON.stringify({ ...valid, closeAt: game.requests.length === 1 ? firstClose : retryClose }) };
    } }).tick();
    assert.equal(game.requests.length, 2);
    const { rejection, ...original } = JSON.parse(game.requests[1].prompt);
    assert.deepEqual(original, JSON.parse(game.requests[0].prompt));
    assert.deepEqual(rejection, { reason: "bad times", closeAt: firstClose, decideAt: valid.decideAt });
    assert.equal(game.posts.length, Number(recovers));
    if (!recovers) assert.equal(game.logs.at(-1), `daily-market 2026-12-07 channels=1 news=missing no-key events=missing no-key skipped bad times closeAt=${retryClose} decideAt=${valid.decideAt}`);
  });
}

test("daily market replaces non-timestamp text in retry prompts and timing logs", async () => {
  const game = setup();
  const closeAt = "Internal launch schedule";
  game.reply({ kind: "ok", text: JSON.stringify({ ...valid, closeAt }) });
  await game.newJob().tick();
  const retryPrompt = game.requests[1].prompt;
  assert.ok(!retryPrompt.includes(closeAt) && !game.logs.join("\n").includes(closeAt));
  assert.equal(JSON.parse(retryPrompt).rejection.closeAt, "(not a timestamp)");
  assert.equal(game.logs.at(-1), `daily-market 2026-12-07 channels=1 news=missing no-key events=missing no-key skipped bad times closeAt=(not a timestamp) decideAt=${valid.decideAt}`);
});

for (const [name, text, maxReads] of [
  ["largest 40 eligible channels", "snow", 40],
  ["shared message budget", "s".repeat(40_000), 1],
] as const) {
  test(`user-token daily market reads ${name}`, async () => {
    const game = setup();
    const channels = Array.from({ length: 42 }, (_, index) => ({
      id: `CROOM${index}`, is_channel: true, is_member: false, num_members: index,
    }));
    const excluded = [{ id: "CMARKET" }, { id: "CPRIVATE", is_private: true },
      { id: "CARCHIVED", is_archived: true }, { id: "CDIRECT", is_im: true }, { id: "CGROUP", is_mpim: true }]
      .map((channel) => ({ is_channel: true, num_members: 100, ...channel }));
    const read: string[] = [];
    let listAttempts = 0;
    const job = game.newJob("dry", { botTeamId: "TWORK", userClient: {
      auth: { test: async () => ({ ok: true, team_id: "TWORK" }) }, conversations: {
      list: async ({ cursor, types, exclude_archived } = {}) => {
        assert.deepEqual([types, exclude_archived], ["public_channel", true]);
        if (maxReads === 40 && ++listAttempts === 1) throw new webApi.WebAPIRateLimitedError(60);
        return cursor === "next" ? { ok: true, channels: channels.slice(20) }
          : { ok: true, channels: [...excluded, ...channels.slice(0, 20)], response_metadata: { next_cursor: "next" } };
      },
      history: async ({ channel }) => {
        read.push(channel);
        return { ok: true, messages: [{ ...game.messages[0], text }] };
      },
    } }, wait: async (delayMs) => { assert.equal(delayMs, 30_000); } });
    assert.deepEqual([await job.tick(), game.history], [true, []]);
    assert.deepEqual(read, channels.reverse().slice(0, maxReads).map(({ id }) => id));
  });
}

for (const [name, teamId, limit, expectedCalls] of [
  ["history 429", "TWORK", "throw", 2],
  ["history ratelimited response", "TWORK", "response", 2],
  ["history request cap", "TWORK", undefined, 45],
  ["workspace mismatch", "TOTHER", undefined, 0],
  ["missing workspace", undefined, undefined, 0],
] as const) {
  test(`user-token daily market handles ${name}`, async () => {
    const game = setup();
    let calls = 0;
    let lists = 0;
    const job = game.newJob("dry", { botTeamId: "TWORK", userClient: {
      auth: { test: async () => ({ ok: true, team_id: teamId }) },
      conversations: {
        list: async () => { lists++; return { ok: true, channels: [{ id: "CREAD", is_channel: true }] }; },
        history: async () => {
          if (++calls === 2 && limit === "throw") throw new webApi.WebAPIRateLimitedError(1);
          if (calls === 2 && limit === "response") return { ok: false, error: "ratelimited" };
          return { ok: true, messages: calls === 1 ? [game.messages[0]] : [],
            response_metadata: { next_cursor: calls <= 45 ? "next" : "" } };
        },
      },
    } });
    assert.deepEqual([await job.tick(), lists, calls], [true, Number(expectedCalls > 0), expectedCalls]);
    if (expectedCalls) assert.equal(JSON.parse(game.requests[0].prompt).recent, "snow [mention] [mention] [user]");
    else assert.match(game.logs[0], /skipped user token workspace mismatch$/);
  });
}

const wrapped = JSON.stringify({ ...valid, criteria: 'Check the report for "snow {observed}".' });
for (const [name, reply, expected] of [
  ["JSON fence", "```json\n" + wrapped + "\n```", "posted created"],
  ["plain fence", "```\n" + wrapped + "\n```", "posted created"],
  ["surrounding prose", `Here is the reply: ${wrapped} Thanks.`, "posted created"],
  ["two objects", `${wrapped}\n${wrapped}`, "skipped multiple objects"], ["junk", "junk", "skipped not JSON"],
  ["top-level array", `[${wrapped}]`, "skipped not JSON"],
]) {
  test(`daily proposal handles ${name}`, async () => {
    const game = setup();
    game.reply({ kind: "ok", text: reply });
    await game.newJob().tick();
    assert.equal(game.logs.at(-1), `daily-market 2026-12-07 channels=1 news=missing no-key events=missing no-key ${expected}`);
  });
}

for (const outcome of ["recovered", "paused", "creator limit"]) {
  test(`daily create handles ${outcome} after moderation`, async () => {
    const game = setup();
    const attempts: [string, number][] = [];
    let time = monday;
    const moderate = createModeration(async () => attempts.length === 2 && outcome === "recovered"
      ? { kind: "ok", probabilities: null, confidence: null } : { kind: "unreachable", error: "timeout" },
    () => time, () => {}, () => {});
    await game.newJob("on", { now: () => time, wait: async (ms) => { time += ms; },
      create: async (actor, id, action) => {
        attempts.push([id, time]);
        return outcome === "creator limit" ? outcome : (await moderate(actor, action.question, action.criteria!)).refusal;
      },
    }).tick();
    const times = outcome === "creator limit" ? [monday] : [monday, monday + 300_000];
    assert.deepEqual(attempts, times.map((at) => ["daily-market:2026-12-07", at]));
    const expected = outcome === "recovered" ? "posted created" : `skipped ${outcome === "paused" ? creationPaused : outcome}`;
    assert.equal(game.logs.at(-1), `daily-market 2026-12-07 channels=1 news=missing no-key events=missing no-key ${expected}`);
  });
}

test("stopping the daily job cancels a pending judge retry", async () => {
  const entered = Promise.withResolvers<void>();
  let attempts = 0;
  const game = setup();
  const job = game.newJob("on", {
    create: async () => { attempts++; return creationPaused; },
    wait: async (_delayMs, signal: AbortSignal) => {
      entered.resolve();
      if (signal) await new Promise<void>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    },
  });
  void job.tick();
  await entered.promise;
  assert.equal(await job.stop(), true);
  assert.equal(attempts, 1);
  assert.equal(game.logs.at(-1), `daily-market 2026-12-07 channels=1 news=missing no-key events=missing no-key skipped ${creationPaused}`);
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
    assert.equal(game.requests.length, name === "malformed" ? 2 : 1);
    assert.deepEqual(game.posts, []);
    if (name === "malformed") assert.match(game.logs.at(-1) ?? "", /skipped unknown field$/);
  });
}

test("daily history starts each channel with a fresh cursor", async () => {
  const game = setup({ second: true });
  game.messages[0].text = "snow ".repeat(9_000);
  await game.newJob().tick();
  assert.deepEqual([game.history, game.posts.length], [["CPUBLIC", "CSECOND"], 1]);
});

test("daily market reads eligible channels and posts only to the market channel", async () => {
  const game = setup({ second: true });
  game.messages[0].text = "snow ".repeat(9_000);
  await game.newJob().tick();
  assert.deepEqual(game.history, ["CPUBLIC", "CSECOND"]);
  assert.deepEqual(game.postChannels, ["CMARKET"]);
});

test("daily prompt fits the UTF-8 and serialized request limits", async () => {
  const game = setup({ questions: ["☃".repeat(11_000)] });
  game.messages[0].text = "🦊".repeat(20_000);
  await game.newJob().tick();
  const request = game.requests[0];
  const { recent, openQuestions } = JSON.parse(request.prompt);
  assert.ok(Buffer.byteLength(recent) > 26_000 && Buffer.byteLength(recent) <= 40_000);
  assert.ok(Buffer.byteLength(JSON.stringify(request)) < 65_536);
  assert.match(recent, /^(?:🦊)+$/u);
  assert.equal(openQuestions[0].length, 11_000);
});

test("daily prompt keeps the newest 30 of 40 long open questions", async () => {
  const game = setup({ questions: Array.from({ length: 40 }, (_entry, index) => `${index} ${"q".repeat(1_600)}`) });
  await game.newJob().tick();
  assert.match(JSON.parse(game.requests[0]?.prompt ?? "{}").openQuestions?.[0] ?? "", /^10 /);
});

test("dry mode leaves today's posting run available", async () => {
  const game = setup();
  await game.newJob("dry").tick(true);
  assert.deepEqual(game.posts, []);
  await game.newJob().tick(true);
  assert.equal(game.posts.length, 1);
});

test("run-once starts under Node with daily markets disabled", () => {
  const path = fileURLToPath(new URL("../src/daily-market/run-once.ts", import.meta.url));
  const result = spawnSync(process.execPath, [path], { env: { DAILY_MARKET: "off" }, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Daily markets are off/);
});

for (const [name, dataSource, feed, expected] of [
  ["sets a line", { id: "github" }, "enough", "status"],
  ["skips an unknown id", { id: "status.openai.com" }, "enough", "bad data source"],
  ["skips a failed feed", { id: "github" }, "failed", "status fetch failed"],
  ["skips a short feed", { id: "github" }, "short", "insufficient history"],
  ["skips an oversized feed", { id: "github" }, "oversized", "status feed too large"],
] as const) {
  test(`status page ${name}`, { timeout: 10_000 }, async () => {
    const game = setup();
    const calls: [string, RequestRedirect | undefined][] = [];
    const created: { question: string; criteria: string; closeAt: number; decideAt: number }[] = [];
    let canceled = false;
    const oversized = new ReadableStream({
      start: (controller) => { controller.enqueue(new Uint8Array(2 ** 20)); controller.enqueue(new Uint8Array(1)); controller.enqueue(new Uint8Array(1)); },
      pull: (controller) => { if (!controller.desiredSize) return; controller.close(); },
      cancel: () => { canceled = true; },
    });
    const incidents = [[1, "major"], [2, "critical"], [4, "major"], [6, "major"], [7, "minor"], [8, "maintenance"], [12, "major"], [16, "minor"]]
      .filter(([days]) => feed !== "short" || Number(days) < 12)
      .map(([days, impact], index) => ({ id: String(index), impact, created_at: new Date(monday - Number(days) * day).toISOString() }));
    game.reply({ kind: "ok", text: JSON.stringify({ ...valid, dataSource }) });
    await game.newJob("on", {
      fetchStatus: async (url, init) => {
        calls.push([String(url), init?.redirect]);
        if (feed === "oversized") return new Response(oversized);
        return feed === "failed" ? new Response(null, { status: 503 }) : Response.json({ incidents });
      },
      create: async (_actor, _id, action) => { created.push(action); return undefined; },
    }).tick();
    assert.equal(game.requests.length, expected === "bad data source" ? 2 : 1);
    assert.deepEqual(calls, expected === "bad data source" ? [] : [["https://www.githubstatus.com/api/v2/incidents.json", "error"]]);
    if (expected !== "status") {
      assert.deepEqual(created, []);
      assert.ok(game.logs.at(-1)?.endsWith(`skipped ${expected}`));
      if (feed === "oversized") assert.equal(canceled, true);
    } else {
      assert.match(created[0].question, /^Will GitHub have 2 or more major or critical outages from Dec 8, 2026, 10:00 AM ET/);
      assert.equal(outageMarketSource(created[0].question), "GitHub");
      assert.match(created[0].criteria, /githubstatus.com\/history.*orange or red.*averaged 1.8 per 7 days.*2 or more in 50% of windows/s);
      assert.equal(created[0].closeAt, monday + day);
      assert.equal(created[0].decideAt, monday + 8 * day + 3_600_000);
    }
  });
}

test("an outage candidate is dropped while its source's market awaits settlement", async (context) => {
  let engineNow = monday - 3 * day;
  const dataDir = mkdtempSync(`${tmpdir()}/monyo-daily-`);
  const engine = openEngine({ dataDir, now: () => engineNow });
  context.after(() => { engine[Symbol.dispose](); rmSync(dataDir, { recursive: true, force: true }); });
  for (const question of ["Will GitHub have 3 or more major or critical outages from Dec 5, 2026, 10:00 AM ET to Dec 12, 2026, 10:00 AM ET?",
    "Will OpenAI have 2 or more major or critical outages from the migration to the new data center?"]) {
    engine.act("OWNER", { kind: "create", question, criteria: "Status page", closeAt: monday - day, decideAt: monday + 6 * day });
  }
  engineNow = monday;
  const game = setup();
  const urls: string[] = [];
  game.reply({ kind: "ok", text: JSON.stringify({ candidates: ["github", "openai"].map((id) => ({ ...valid, dataSource: { id } })) }) });
  await game.newJob("on", { openQuestions: engine.unsettledMarketQuestions,
    fetchStatus: async (url) => { urls.push(String(url)); return new Response(null, { status: 503 }); } }).tick();
  assert.deepEqual(urls, ["https://status.openai.com/api/v2/incidents.json"]);
});

for (const [name, countWindowStart] of [
  ["rejects a late close", new Date(monday + day).toISOString()],
  ["requires a counting window declaration", undefined],
] as const) {
  test(`daily timing ${name}`, async () => {
    const game = setup();
    game.reply({ kind: "ok", text: JSON.stringify({ ...valid, countWindowStart }) });
    await game.newJob().tick();
    assert.deepEqual(game.posts, []);
    assert.equal(game.logs.at(-1), `daily-market 2026-12-07 channels=1 news=missing no-key events=missing no-key skipped bad counting window closeAt=${valid.closeAt} decideAt=${valid.decideAt}`);
  });
}

test("daily markets decide within 48 hours of the close or of the counting window's end", async () => {
  const iso = (time: number) => new Date(time).toISOString();
  const counted = (end: number, decide: number) => ({ ...valid, countWindowStart: valid.closeAt, countWindowEnd: iso(end), decideAt: iso(decide) });
  const incidents = [1, 4, 6, 12, 16].map((days, index) => ({ id: String(index), impact: "major", created_at: iso(monday - days * day) }));
  const source = statusSource({ id: "github" });
  const outage = source && await statusMarket(source, monday, async () => Response.json({ incidents }), new AbortController().signal);
  assert.ok(typeof outage === "object");
  const cases = [[{ ...valid, decideAt: iso(monday + 4 * day) }, "ok"], [{ ...valid, decideAt: iso(monday + 4 * day + 3_600_000) }, "decide too late"],
    [counted(monday + 5 * day, monday + 7 * day), "ok"], [counted(monday + 5 * day, monday + 8 * day), "decide too late"],
    [{ ...counted(outage.closeAt + 7 * day, outage.decideAt), dataSource: { id: "github" }, closeAt: iso(outage.closeAt), countWindowStart: iso(outage.closeAt) }, "ok"],
    [{ ...valid, dataSource: { id: "github" }, decideAt: iso(monday + 9 * day) }, "ok"]] as const;
  assert.deepEqual(cases.map(([candidate]) => (proposal(JSON.stringify(candidate), monday) as { reason?: string }).reason ?? "ok"), cases.map(([, want]) => want));
});

function pickerGame(questions = ["Already open?"]) {
  const game = setup({ questions });
  const second = { ...valid, question: "Will it rain?" };
  game.reply({ kind: "ok", text: JSON.stringify({ candidates: [valid, { ...valid, question: "Already open?" }, second] }) });
  const created: string[] = [];
  const offers: string[][] = [];
  const marks: OfferOutcome[] = [];
  const records: PickLogEntry[] = [];
  const job = () => game.newJob("on", {
    pickerId: "UPICK", record: (entry) => records.push(entry),
    create: async (actor, id, action) => { created.push(`${actor}/${id}/${action.question}`); return undefined; },
    offer: async (_picker, _date, candidates) => {
      offers.push(candidates.map(({ question }) => question));
      return { channel: "DPICK", ts: "9" };
    },
    markOffer: async (_pick, outcome) => { marks.push(outcome); },
  });
  return { game, job, created, offers, marks, records };
}

test("daily market DMs the picker its ranked candidates instead of posting", async () => {
  const { game, job, created, offers, records } = pickerGame();
  await job().tick();
  assert.deepEqual(offers, [["Will it snow?", "Will it rain?"]]);
  assert.deepEqual(created, []);
  assert.deepEqual(game.state().pending?.candidates.map(({ question }) => question), ["Will it snow?", "Will it rain?"]);
  assert.deepEqual([game.state().pending?.channel, game.state().pending?.ts], ["DPICK", "9"]);
  assert.deepEqual(records[0], { kind: "candidates", date: "2026-12-07", candidates: ["Will it snow?", "Will it rain?"],
    offered: ["Will it snow?", "Will it rain?"].map((question) => ({ question,
      catalyst: valid.catalyst, category: "weather", estimatedPrior: valid.estimatedPrior })),
    skipped: [{ question: "Already open?", reason: "duplicate open question" }] });
  assert.match(JSON.stringify(dailyPickMessage("2026-12-07", game.state().pending?.candidates ?? []).blocks[1]),
    /\\nCatalyst: Weather service forecast, Dec 8 · 40% yes"/);
});

test("a choice candidate needs no prior and its DM line shows no percent", async () => {
  const { game, job, offers } = pickerGame();
  const choice = { ...valid, marketKind: "choice", choices: ["Rain", "Snow"], estimatedPrior: undefined };
  game.reply({ kind: "ok", text: JSON.stringify({ candidates: [choice] }) });
  await job().tick();
  assert.deepEqual(offers, [["Will it snow?"]]);
  assert.match(JSON.stringify(dailyPickMessage("2026-12-07", game.state().pending?.candidates ?? []).blocks[1]),
    /\\nCatalyst: Weather service forecast, Dec 8"/);
});

const noCatalyst = { ...valid, catalyst: undefined };
for (const [name, candidate, reason] of [
  ["a 10% prior", { ...valid, estimatedPrior: { ...valid.estimatedPrior, yes: 0.1 } }, "prior out of range"],
  ["a 90% prior", { ...valid, estimatedPrior: { ...valid.estimatedPrior, yes: 0.9 } }, "prior out of range"],
  ["a catalyst after decideAt", { ...valid, catalyst: { ...valid.catalyst, date: new Date(monday + 3 * day + 1).toISOString() } },
    "catalyst outside window"],
  ["a missing catalyst", noCatalyst, "bad catalyst"],
] as const) {
  test(`daily market drops ${name}`, async () => {
    const game = setup();
    game.reply({ kind: "ok", text: JSON.stringify(candidate) });
    await game.newJob().tick();
    assert.deepEqual(game.posts, []);
    assert.equal(game.logs.at(-1), `daily-market 2026-12-07 channels=1 news=missing no-key events=missing no-key skipped ${reason}`);
  });
}

test("daily market posts a market whose catalyst falls between closeAt and decideAt", async () => {
  const game = setup();
  game.reply({ kind: "ok", text: JSON.stringify({ ...valid, catalyst: { ...valid.catalyst, date: valid.decideAt } }) });
  await game.newJob().tick();
  assert.equal(game.posts.length, 1);
});

test("daily market skip log names every candidate's reason", async () => {
  const game = setup();
  const late = { ...valid, catalyst: { ...valid.catalyst, date: new Date(monday + 4 * day).toISOString() } };
  const sure = { ...valid, estimatedPrior: { ...valid.estimatedPrior, yes: 0.9 } };
  game.reply({ kind: "ok", text: JSON.stringify({ candidates: [late, sure, late] }) });
  await game.newJob().tick();
  assert.equal(game.logs.at(-1),
    "daily-market 2026-12-07 channels=1 news=missing no-key events=missing no-key skipped catalyst outside window x2, prior out of range x1");
});

test("only the picker's first tap posts the chosen candidate", async () => {
  const { game, job, created, marks, records } = pickerGame();
  const daily = job();
  await daily.tick();
  await daily.pick("UOTHER", "2026-12-07:1");
  assert.deepEqual(created, []);
  await daily.pick("UPICK", "2026-12-07:1");
  await daily.pick("UPICK", "2026-12-07:0");
  assert.deepEqual(created, ["UBOT/daily-market:2026-12-07/Will it rain?"]);
  assert.deepEqual(marks, [{ question: "Will it rain?", refusal: undefined }]);
  assert.equal(game.state().pending, undefined);
  assert.deepEqual(records.at(-1), { kind: "pick", date: "2026-12-07", pick: 1, question: "Will it rain?", outcome: "created" });
  assert.deepEqual(game.state().recentDaily, [{ question: "Will it rain?", category: "weather", date: "2026-12-07" }]);
  game.setNow(monday + 3 * 3_600_000);
  await daily.tick();
  assert.equal(created.length, 1);
});

test("a single survivor after noon gets a one-button DM and posts only on the tap", async () => {
  const { game, job, created, offers } = pickerGame();
  game.reply({ kind: "ok", text: JSON.stringify({ candidates: [valid, { ...valid, question: "Already open?" }] }) });
  game.setNow(Date.parse("2026-12-07T21:00:00Z"));
  const daily = job();
  await daily.tick();
  assert.deepEqual([created, offers], [[], [["Will it snow?"]]]);
  await daily.pick("UPICK", "2026-12-07:0");
  assert.deepEqual(created, ["UBOT/daily-market:2026-12-07/Will it snow?"]);
});

for (const tapFirst of [false, true]) {
  test(`unpicked candidates expire at Eastern midnight without posting${tapFirst ? " when a late tap arrives first" : ""}`, async () => {
    const { game, job, created, marks, records } = pickerGame();
    const daily = job();
    for (const time of [monday, Date.parse("2026-12-08T04:59:00Z")]) { game.setNow(time); await daily.tick(); }
    assert.equal(game.state().pending?.date, "2026-12-07");
    game.setNow(Date.parse("2026-12-08T05:00:00Z"));
    for (const step of tapFirst ? ["pick", "tick"] : ["tick", "pick"]) await (step === "pick" ? daily.pick("UPICK", "2026-12-07:0") : daily.tick());
    assert.deepEqual([created, marks, game.state().pending], [[], [{ expired: true }], undefined]);
    assert.deepEqual(records.at(-1), { kind: "expired", date: "2026-12-07", candidates: ["Will it snow?", "Will it rain?"] });
  });
}

test("without a picker the top candidate posts right away", async () => {
  const { game, created, offers } = pickerGame();
  await game.newJob("on", {
    create: async (actor, id, action) => { created.push(`${actor}/${id}/${action.question}`); return undefined; },
    offer: async () => { offers.push([]); return undefined; },
  }).tick();
  assert.deepEqual(created, ["UBOT/daily-market:2026-12-07/Will it snow?"]);
  assert.deepEqual(offers, []);
});

test("a picker with no DM wired fails the run and creates nothing", async () => {
  const { game, created } = pickerGame();
  await game.newJob("on", { pickerId: "UPICK", create: async (_actor, _id, action) => { created.push(action.question); return undefined; } }).tick();
  assert.deepEqual([created, game.logs.at(-1)], [[], "daily-market 2026-12-07 channels=1 news=missing no-key events=missing no-key failed no picker DM configured"]);
});

test("saved daily state without candidates loads, and a bad pending pick is dropped alone", () => {
  const base = { ...emptyState(), dailyMarket: { lastRunDate: "2026-12-04", notedChannels: ["CGENERAL"] } };
  assert.deepEqual(parseState(Buffer.from(JSON.stringify(base))).dailyMarket, base.dailyMarket);
  const pending = { date: "2026-12-07", pickerId: "UPICK", candidates: [{ ...valid, closeAt: 1, decideAt: 2 }] };
  const saved = { ...base, dailyMarket: { ...base.dailyMarket, pending, recentDaily: [{ question: "Snow?", date: "2026-12-04" }] } };
  assert.deepEqual(parseState(Buffer.from(JSON.stringify(saved))).dailyMarket, saved.dailyMarket);
  const broken = { ...base, dailyMarket: { ...base.dailyMarket, pending: { date: "today" } } };
  assert.deepEqual(parseState(Buffer.from(JSON.stringify(broken))).dailyMarket, base.dailyMarket);
  const badMemory = { ...base, dailyMarket: { ...base.dailyMarket, recentDaily: [{ question: 1 }] } };
  assert.deepEqual(parseState(Buffer.from(JSON.stringify(badMemory))).dailyMarket, base.dailyMarket);
});

test("a posted daily market joins the newest seven sent in the next request", async () => {
  const game = setup();
  const older = Array.from({ length: 7 }, (_entry, index) => ({ question: `Old ${index}?`, date: "2026-12-04" }));
  let saved: ReturnType<Parameters<typeof dailyMarketJob>[0]["state"]> = { notedChannels: [], recentDaily: older };
  await game.newJob("on", { state: () => structuredClone(saved), save: (next) => { saved = structuredClone(next); } }).tick();
  assert.deepEqual(JSON.parse(game.requests[0].prompt).recentDaily, older);
  assert.deepEqual(saved.recentDaily, [{ question: "Will it snow?", category: "weather", date: "2026-12-07" }, ...older.slice(0, 6)]);
});

test("a picked candidate that now duplicates an open market is not posted", async () => {
  const questions = ["Already open?"];
  const { job, created, marks, records } = pickerGame(questions);
  const daily = job();
  await daily.tick();
  questions.push("will it RAIN");
  await daily.pick("UPICK", "2026-12-07:1");
  assert.deepEqual(created, []);
  assert.deepEqual(marks, [{ question: "Will it rain?", refusal: "A market like this is already open." }]);
  assert.deepEqual(records.at(-1), { kind: "pick", date: "2026-12-07", pick: 1, question: "Will it rain?", outcome: "duplicate open question" });
});

test("a retry listing five rejected candidates fits the request limit", async () => {
  const game = setup();
  game.messages[0].text = '"'.repeat(40_000);
  const closeAt = "2026-12-07T15:00:00.123456789+05:00";
  game.reply({ kind: "ok", text: JSON.stringify({ candidates: Array.from({ length: 5 }, () => ({ ...valid, closeAt })) }) });
  await game.newJob().tick();
  assert.equal(JSON.parse(game.requests[1].prompt).rejection.candidates.length, 5);
  assert.ok(Buffer.byteLength(JSON.stringify(game.requests[1])) < 65_536);
});

const newsResult = (excerpt: string) => ({ url: "https://news.example/dave", title: "Dave <@U01234567> earnings", publish_date: "2026-12-06", excerpts: [excerpt] });
const newsFetch = (calls: RequestInit[], results: unknown[]): typeof fetch => async (_url, init) => {
  calls.push(init ?? {});
  return new Response(JSON.stringify({ search_id: "s", results, session_id: "s" }));
};

test("daily prompt carries redacted news results next to Slack messages", async () => {
  const game = setup();
  const calls: RequestInit[] = [];
  await game.newJob("on", { newsKey: "key", fetchNews: newsFetch(calls, [newsResult("Cash advance volume rose.")]) }).tick();
  assert.equal(new Headers(calls[0].headers).get("x-api-key"), "key");
  assert.equal(JSON.parse(String(calls[0].body)).advanced_settings.source_policy.after_date, "2026-12-05");
  assert.ok(JSON.parse(String(calls[0].body)).advanced_settings.source_policy.include_domains.includes("bankingdive.com"));
  const { news, recent } = JSON.parse(game.requests[0].prompt);
  assert.deepEqual(news, [{ title: "Dave [mention] earnings", url: "https://news.example/dave", date: "2026-12-06", excerpt: "Cash advance volume rose." }]);
  assert.equal(recent, "snow [mention] [mention] [user]\nolder");
  assert.match(game.logs.at(-1) ?? "", /channels=1 news=1 events=3 posted created$/);
});

for (const [reason, fetchNews] of [
  ["error", async () => { throw new Error("offline"); }],
  ["http-500", async () => new Response("", { status: 500 })],
  ["empty", newsFetch([], [])],
] as const) {
  test(`daily market runs on Slack alone when news search is ${reason}`, async () => {
    const game = setup();
    await game.newJob("on", { newsKey: "key", fetchNews }).tick();
    assert.deepEqual(JSON.parse(game.requests[0].prompt).news, []);
    assert.equal(game.logs.at(-1), `daily-market 2026-12-07 channels=1 news=missing ${reason} events=missing ${reason} posted created`);
  });
}

test("news is capped so the daily request stays under its byte limit", async () => {
  const game = setup({ questions: ["☃".repeat(11_000)] });
  game.messages[0].text = "🦊".repeat(20_000);
  const results = Array.from({ length: 10 }, () => ({ ...newsResult("x".repeat(2_000)), title: "t".repeat(400), url: `https://news.example/${"p".repeat(400)}` }));
  await game.newJob("on", { newsKey: "key", fetchNews: newsFetch([], results) }).tick();
  const { news } = JSON.parse(game.requests[0].prompt);
  assert.ok(news.length > 0 && Buffer.byteLength(JSON.stringify(news)) <= 8_000);
  assert.ok(Buffer.byteLength(JSON.stringify(game.requests[0])) < 65_536 - 512);
});

test("news-only day skips when open questions leave no room for news", async () => {
  const game = setup({ questions: ["q".repeat(63_000)] });
  game.messages.length = 0;
  await game.newJob("on", { newsKey: "key", fetchNews: newsFetch([], [newsResult("x".repeat(2_000))]) }).tick();
  assert.equal(game.requests.length, 0);
  assert.equal(game.logs.at(-1), "daily-market 2026-12-07 channels=1 news=1 events=3 skipped open questions leave no room for messages");
});

const eventGroups = { markets: /earnings/, sports: /NFL/, culture: /movie/ };
const eventsFetch = (failing: (keyof typeof eventGroups)[]): typeof fetch => async (_url, init) => {
  const body = JSON.parse(String(init?.body));
  const group = (Object.keys(eventGroups) as (keyof typeof eventGroups)[]).find((name) => eventGroups[name].test(body.objective));
  if (!group || body.advanced_settings.source_policy.include_domains) return new Response(JSON.stringify({ results: [] }));
  if (failing.includes(group)) return new Response("", { status: 500 });
  return new Response(JSON.stringify({ results: [{ ...newsResult(`${group} on 2026-12-10`), title: group }] }));
};

for (const [failing, expected, logged] of [
  [[], ["markets", "sports", "culture"], "events=3"],
  [["sports"], ["markets", "culture"], "events=2 events-missing=sports:http-500"],
  [["markets", "sports", "culture"], [], "events=missing http-500"],
] as const) {
  test(`daily prompt carries scheduled events with ${failing.length} failed groups`, async () => {
    const game = setup();
    await game.newJob("on", { newsKey: "key", fetchNews: eventsFetch([...failing]) }).tick();
    const { events } = JSON.parse(game.requests[0].prompt);
    assert.deepEqual(events.map(({ title }: { title: string }) => title), expected);
    assert.ok(events.every(({ excerpt }: { excerpt: string }) => excerpt.length <= 300));
    assert.equal(game.logs.at(-1), `daily-market 2026-12-07 channels=1 news=missing empty ${logged} posted created`);
  });
}

test("capped events keep items from every group when all three are full", async () => {
  const game = setup();
  const fullFetch: typeof fetch = async (url, init) => {
    const body = await (await eventsFetch([])(url, init)).json();
    const [first] = body.results;
    return new Response(JSON.stringify({ results: first ? Array.from({ length: 5 }, () => ({ ...first, excerpts: ["x".repeat(400)], title: `${first.title} ${"t".repeat(200)}` })) : [] }));
  };
  await game.newJob("on", { newsKey: "key", fetchNews: fullFetch }).tick();
  const { events } = JSON.parse(game.requests[0].prompt);
  assert.ok(events.length < 15 && Buffer.byteLength(JSON.stringify(events)) <= 5_000);
  assert.deepEqual(new Set(events.map(({ title }: { title: string }) => title.split(" ")[0])), new Set(["markets", "sports", "culture"]));
});
