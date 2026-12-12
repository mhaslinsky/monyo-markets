import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac, hkdfSync, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { App, webApi } from "@slack/bolt";
import type { types, ViewErrorsResponseAction, ViewStateValue, ViewUpdateResponseAction } from "@slack/bolt";
import { openEngine } from "../src/engine/index.ts";
import type { Quote, SiteManage, SiteTrade } from "../src/engine/index.ts";
import { themes } from "@monyo-markets/contract";
import { requestDigest, startActionListener } from "../src/actions/index.ts";
import { signedAction } from "@monyo-markets/site-server";
import { marketHandlers } from "../src/slack/index.ts";
import { marketList, marketPost } from "../src/slack/index.ts";
import { openSlackMarket, slackConfig, startSlack } from "../src/slack/index.ts";
import { emptyState, isKnownAuditEntry, leagueDeadline, parlayCriteria, parseState } from "@monyo-markets/contract";
import type { ModelRequest, ModelResult, ShopItem, State } from "@monyo-markets/contract";
import { marketOddsCheck } from "../src/slack/market-odds.ts";
import { tasteJudge } from "../src/slack/taste-judge.ts";
import { appendAudit } from "../src/admin/index.ts";
import { UnconfirmedSaveError } from "../src/storage/index.ts";
import { generateVAPIDKeys } from "web-push";

const now = Date.parse("2026-12-03T15:00:00Z");
const location = { channel: "CMARKETS", ts: "1234.5678" };
const noop = async () => {};
const viewText = (view?: types.View) => (view?.blocks[0] as types.SectionBlock | undefined)?.text?.text;
const channelMembers = ["UCREATOR", "UPLAYER", "UOTHER"];
const tasteKey = "test-liquid-key";
const oddsQuestion = "Will the throw up question reach 45% yes before Dec 11th 11:59pm";
const oddsRefusal = "Markets can't bet on other markets' odds.";
const decision = (choice = "ok") => Response.json({ model: "d1.3-ultra", answers: { verdict: {
  type: "choice", choice, confidence: 0.9822,
  probabilities: { ok: 0.9866, harassment: 0.0049, offensive: 0.0024, confidential: 0.0059 },
} }, usage: { input_tokens: 132, output_tokens: 0, cost: 0.000005544 } });

function fixture(context: TestContext, members: webApi.WebClient["conversations"]["members"] = async () => ({ ok: true, members: channelMembers }), schedule?: Parameters<typeof marketHandlers>[0]["schedule"],
  { askOdds, buyFeeBasisPoints = 0, ...judgeOptions }: Pick<Parameters<typeof tasteJudge>[0], "apiKey" | "fetch">
    & { askOdds?: Parameters<typeof marketOddsCheck>[0]["model"]; buyFeeBasisPoints?: number } = { apiKey: tasteKey, fetch: async () => decision() },
  listUsers: webApi.WebClient["users"]["list"] = async () => ({ ok: true, members: [] }), moderators: string[] = [],
  onPost?: (post: { channel: string; text?: string }) => void | Promise<void>, shopCatalog?: readonly ShopItem[], siteOrigin?: string,
  sendResultPush?: Parameters<typeof marketHandlers>[0]["sendResultPush"], players: State["players"] = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-slack-"));
  let clock = 0;
  let tradeTime = now;
  const options = { dataDir, now: () => tradeTime, adminIds: ["UENV"], bankruptcyThreshold: 1001, botUserId: "UBOT", liquidity: 100, buyFeeBasisPoints, shopCatalog };
  writeFileSync(join(dataDir, "state.json"), JSON.stringify({ ...emptyState(), admins: ["UADMIN"], moderators, players }));
  const posts: { text?: string; blocks?: (types.Block | types.KnownBlock)[]; channel: string }[] = [];
  const reminders: typeof posts = [];
  const replies: { text?: string; blocks?: (types.Block | types.KnownBlock)[]; response_type?: string }[] = [];
  const views: types.View[] = [];
  const updates: { view: types.View; view_id?: string; hash?: string }[] = [];
  const errors: (ViewErrorsResponseAction | ViewUpdateResponseAction | undefined)[] = [];
  const logs: string[] = [];
  const loggedErrors: unknown[] = [];
  const failures = { post: false, dm: false, updateTs: "", nextUpdate: false, nextPost: undefined as Error | undefined };
  const open = () => openSlackMarket(options, {
    listUsers, siteOrigin, sendResultPush,
    schedule, membershipClient: { members }, monotonicNow: () => clock, marketChannel: location.channel,
    log: (message, error) => { logs.push(message); loggedErrors.push(error); },
    checkMarketOdds: marketOddsCheck({ model: askOdds ?? { complete: async () => ({ kind: "ok", text: "no" }) } }, (line) => logs.push(line)),
    judge: tasteJudge({ ...judgeOptions, monotonicNow: () => clock, log: (message) => logs.push(message) }),
    client: {
      chat: {
        postMessage: async (post) => {
          const refusal = failures.nextPost;
          failures.nextPost = undefined;
          if (refusal) throw refusal;
          if (failures.post || (failures.dm && post.channel.startsWith("D"))) throw new Error("Slack unavailable");
          ("text" in post && post.text?.startsWith("Remember to block anyone from betting who can change the result of ") ? reminders : posts).push(post);
          const pending = onPost?.(post);
          if (pending) await pending;
          return { ok: true, ...location };
        },
        update: async (post) => {
          if (failures.nextUpdate) {
            failures.nextUpdate = false;
            throw new Error("Slack update unavailable");
          }
          if (post.ts === failures.updateTs) throw new Error("Slack update unavailable");
          posts.push(post);
          return { ok: true };
        },
        postEphemeral: async (post) => { replies.push({ text: "text" in post ? post.text : undefined, blocks: "blocks" in post ? post.blocks : undefined }); return { ok: true }; },
      },
      views: { open: async ({ view }) => { views.push(view); return { ok: true }; } },
      conversations: { open: async (request) => ({ ok: true, channel: { id: "users" in request ? request.users?.replace(/^U/, "D") : undefined } }) },
    },
    createViews: { update: async (update) => { updates.push(update); return { ok: true }; } },
  });
  let { engine, handlers } = open();
  context.after(() => { engine[Symbol.dispose](); rmSync(dataDir, { recursive: true, force: true }); });
  let nextId = 0;
  const ack = context.mock.fn(noop);
  const interaction = (actorId: string) => ({ actorId, ...location, interactionId: String(++nextId), triggerId: "trigger-test", ack });
  const respond = async (reply: typeof replies[number]) => { replies.push(reply); };
  const submission = (actorId: string, private_metadata: string, values: Record<string, ReturnType<typeof field>>) => {
    const interactionId = String(++nextId);
    return { actorId, interactionId, view: { id: interactionId, hash: "stale", private_metadata, state: { values } },
      ack: async (response?: (typeof errors)[number]) => { errors.push(response); } };
  };
  async function create(question = "Will it ship?", closeAtSeconds?: number) {
    await handlers.submitCreate(submission("UCREATOR", location.channel, creationFields(question, closeAtSeconds)));
    return engine.act("UCREATOR", { kind: "markets" })[0];
  }
  async function quote(actorId: string, marketId: string) {
    await handlers.submitTrade(submission(actorId, JSON.stringify({ marketId, trade: "buy", channel: location.channel }), {
      side: selection("YES"), amount: field({ value: "100" }),
    }));
    assert.match(replies.at(-1)?.text ?? "", new RegExp(`shares.*${buyFeeBasisPoints ? 102 : 100} credits.*50%`));
    return confirmValue();
  }
  function confirmValue() {
    const block = replies.at(-1)?.blocks?.find((entry) => entry.type === "actions") as types.ActionsBlock;
    const button = block.elements[0] as types.Button;
    assert.equal(button.action_id, "market_confirm");
    assert.ok(button.value);
    return button.value;
  }
  const press = (actorId: string, actionId: string, value: string, interactionId?: string) =>
    handlers.press({ ...interaction(actorId), ...(interactionId ? { interactionId } : {}), actionId, value, respond });
  const command = (text: string, actorId = "UPLAYER") => handlers.command({ ...interaction(actorId), text, respond });
  return { ack, create, quote, confirmValue, press, command, posts, reminders, replies, views, errors, handlers, submission, engine, options, logs, loggedErrors, failures, updates,
    restart: () => { engine[Symbol.dispose](); ({ engine, handlers } = open()); return handlers; },
    advance: (ms: number) => { clock += ms; }, atMinute: (minute: number) => { tradeTime = now + minute * 60_000; } };
}

for (const failure of ["none", "lost response", "rate limit"] as const) test(`a Final league posts one saved podium across restart (${failure})`, async context => {
  let duringPost: ReturnType<typeof parseState> | undefined;
  const { engine, handlers, options, posts, atMinute, restart, failures } = fixture(context, undefined, undefined, undefined, undefined, [], () => {
    duringPost = parseState(readFileSync(join(options.dataDir, "state.json")));
    if (failure === "lost response") throw new Error("Slack response lost after accepting the post");
  });
  await handlers.startLeaguePodiums();
  const fields = { eventKind: "league", name: "Q1 & 2027", description: "", startsAt: now, endsAt: now + 60_000 } as const;
  const league = engine.act("UADMIN", { kind: "createEvent", ...fields });
  const { id: marketId } = engine.act("UCREATOR", { kind: "create", question: "Will it rain?", criteria: "Official weather report",
    closeAt: now + 60_000, decideAt: now + 120_000 });
  const quote = engine.act("UPLAYER", { kind: "quote", marketId, side: "YES", amount: 100, trade: "buy" });
  engine.act("UPLAYER", { kind: "confirm", quoteId: quote.id });
  engine.act("UCREATOR", { kind: "close", marketId });
  engine.act("UCREATOR", { kind: "resolve", marketId, winner: "YES" });
  const finalMinute = (leagueDeadline(league) - now) / 60_000;
  atMinute(finalMinute);
  if (failure === "rate limit") failures.nextPost = new webApi.WebAPIHTTPError(429, "Too Many Requests", { "retry-after": "60" });
  engine.act("UADMIN", { ...fields, kind: "updateEvent", eventId: league.id, name: "Renamed" });
  await Promise.resolve();
  await handlers.waitForLeaguePodiums();
  if (failure === "rate limit") assert.deepEqual([posts.length, engine.pendingLeaguePodiums()], [0, [league.id]]);
  const restarted = restart();
  await restarted.startLeaguePodiums();
  if (failure === "rate limit") {
    assert.equal(posts.length, 0);
    atMinute(finalMinute + 1);
    await restarted.publishLeaguePodiums();
  }
  assert.deepEqual(posts.map(({ channel, text }) => ({ channel, text })), [{ channel: location.channel,
    text: `Q1 &amp; 2027 podium\n1st · <@UPLAYER> · +${quote.shares - quote.credits} credits` }]);
  assert.equal(duringPost?.events?.[league.id].snapshot?.rows[0].net, quote.shares - quote.credits);
  const saved = parseState(readFileSync(join(options.dataDir, "state.json")));
  assert.deepEqual(saved.events?.[league.id].podium?.post, failure === "lost response" ? undefined : location);
});

for (const delayed of [false, true]) test(`a sell-back alerts reviewers and identifies the partner${delayed ? " after an unrelated sale and a late redemption" : ""}`, async context => {
  const delivered = Promise.withResolvers<void>();
  const { engine, press, posts, options, atMinute, handlers } = fixture(context, undefined, undefined, undefined, undefined,
    ["UADMIN", "UMOD"], post => { if (post.channel === "DMOD" && post.text?.startsWith("Teaming update")) delivered.resolve(); });
  const question = "Will someone throw up at the holiday party?";
  const { id: marketId } = engine.act("UCREATOR", { kind: "create", question, criteria: "Party witnesses",
    closeAt: now + 86_400_000, decideAt: now + 172_800_000 });
  const quote = (actor: string, minute: number, side: string, amount: number, trade: "buy" | "sell" = "buy") => {
    atMinute(minute);
    return engine.act(actor, { kind: "quote", marketId, trade, side, amount });
  };
  const buy = (actor: string, minute: number, side: string, amount: number) =>
    engine.act(actor, { kind: "confirm", quoteId: quote(actor, minute, side, amount).id });
  const oldPosition = delayed ? buy("UOLD", 0, "YES", 25).quote : undefined;
  const sellMinute = delayed ? 89 : 46;
  for (const budget of Array<number>(8).fill(100)) buy("UPLAYER", 31, "NO", budget);
  const partner = buy("UOTHER", 36, "YES", 50).quote;
  const other = buy("UTHIRD", 42, "YES", 50).quote;
  if (oldPosition) {
    const oldSale = quote("UOLD", 45, "YES", oldPosition.shares, "sell");
    assert.ok(oldSale.credits > 0);
    engine.act("UOLD", { kind: "confirm", quoteId: oldSale.id });
  }
  const sell = quote("UPLAYER", sellMinute, "NO", 800, "sell");
  await press("UPLAYER", "market_confirm", sell.id, "holiday-sell");
  await press("UPLAYER", "market_confirm", sell.id, "holiday-sell");
  const state = () => parseState(readFileSync(join(options.dataDir, "state.json")));
  assert.equal(state().flags?.length, 1);
  const reviewerDms = () => posts.filter(post => post.channel === "DADMIN" || post.channel === "DMOD");
  assert.deepEqual(reviewerDms().map(post => post.channel), ["DADMIN", "DMOD"]);
  engine.act("UADMIN", { kind: "setModerator", userId: "UMOD", enabled: false, reason: "Shift ended", source: "slack" }, "shift-ended");
  const lastQuote = quote("UOTHER", sellMinute + (delayed ? 3 : 4), "NO", 50);
  const cashout = { kind: "confirm", quoteId: lastQuote.id } as const;
  assert.equal(handlers.siteTrade("UOTHER", "cash-out", "digest", cashout).status, 200);
  assert.equal(handlers.siteTrade("UOTHER", "cash-out", "digest", cashout).status, 200);
  assert.ok((lastQuote.redeemed ?? 0) > 100);
  const [flag] = state().flags ?? [];
  assert.equal(state().flags?.length, 1);
  assert.equal(flag.sellerId, "UPLAYER");
  if (!delayed) assert.equal(flag.loss, 688);
  assert.deepEqual(flag.counterparties.map(({ userId, paid, received }) => [userId, paid, received]),
    [["UOTHER", 100, lastQuote.redeemed]]);
  await delivered.promise;
  const dms = reviewerDms();
  assert.deepEqual(dms.map(post => post.channel), ["DADMIN", "DMOD", "DADMIN", "DMOD"]);
  assert.ok(dms[0].text?.includes(`<@UPLAYER> lost ${flag.loss} buying and selling NO within ${sellMinute - 31} minutes. Traded in between: <@UOTHER> (${partner.shares} YES for 50), <@UTHIRD> (${other.shares} YES for 50)`));
  assert.equal(dms[2].text, `Teaming update on “${question}”: <@UOTHER> cashed out ${lastQuote.redeemed} for 100 paid.`);
  if (!delayed) for (const dm of [dms[0], dms[2]]) context.diagnostic(dm.text ?? "");
});

for (const scenario of [
  { name: "YES/NO", fields: {}, status: 200 },
  { name: "market odds", fields: { question: oddsQuestion }, status: 422, text: oddsRefusal, odds: { kind: "ok", text: "yes" } as const },
  { name: "market odds in choices", status: 422, text: oddsRefusal,
    fields: { question: "Which range will it end in?", marketKind: "choice", choices: ["Budget market YES above 60%", "Budget market YES at or below 60%"] } },
  { name: "inflation", fields: { question: "Will inflation pass 3%?" }, status: 200, odds: { kind: "ok", text: "no" } as const },
  { name: "odds helper down", fields: {}, status: 200, odds: { kind: "error", reason: "HTTP 503" } as const, skipped: "helper error" },
  { name: "unclear odds reply", fields: {}, status: 200, odds: { kind: "ok", text: "I can't tell." } as const, skipped: "expected yes or no" },
  { name: "condition", fields: { question: "Will the new office open by June?",
    criteria: "Use the facilities announcement. Counts only if the budget market resolves YES." },
    status: 200, odds: { kind: "ok", text: "no" } as const },
  { name: "parlay", fields: { question: "Will the office budget pass and the train run late?" },
    status: 200, odds: { kind: "ok", text: "yes" } as const },
  { name: "announcement failure", fields: {}, status: 200 },
  { name: "multiple choice with pledge", fields: { marketKind: "choice", choices: ["Red", "Blue"], creatorWontBet: true }, status: 200 },
  { name: "past close", fields: { closeAt: now - 1 }, status: 422, text: "Betting must close in the future." },
  { name: "too few choices", fields: { marketKind: "choice", choices: ["Red"] }, status: 422, text: "Enter 2 to 10 unique choices, up to 40 characters each" },
  { name: "too many choices", fields: { marketKind: "choice", choices: Array.from({ length: 11 }, (_, index) => String(index)) }, status: 422, text: "Enter 2 to 10 unique choices, up to 40 characters each" },
  { name: "empty question", fields: { question: "" }, status: 422, text: "Question is required" },
  { name: "judge recovery", fields: {}, status: 422, text: /paused/ },
  { name: "judge refusal", fields: {}, status: 422, text: /coworker/ },
  { name: "non-member", fields: { actorId: "UOUTSIDE" }, status: 403, text: "Join #monyo-markets to play." },
  { name: "unsigned", fields: {}, status: 401, text: "Invalid signature." },
]) test(`site create: ${scenario.name}`, { timeout: 20_000 }, async context => {
  let judgeDown = scenario.name === "judge recovery";
  let judgeState: string | undefined;
  const transition = Promise.withResolvers<void>();
  const completeOdds = async ({ prompt }: ModelRequest): Promise<ModelResult> => scenario.odds ??
    { kind: "ok", text: JSON.parse(prompt).choices?.[0] === "Budget market YES above 60%" ? "yes" : "no" };
  const { handlers, engine, posts, reminders, failures, logs, options, command, replies } = fixture(context, undefined, undefined, {
    askOdds: { complete: completeOdds },
    apiKey: tasteKey, fetch: async (_url, request) => {
      judgeState = JSON.parse(String(request?.body)).state;
      return judgeDown ? new Response(null, { status: 503 }) : decision(scenario.name === "judge refusal" ? "harassment" : "ok");
    },
  }, undefined, [], post => { if (post.text?.endsWith("Parlay> · resolved NO")) transition.resolve(); }, undefined,
  scenario.name === "parlay" ? "https://markets.example.com" : undefined);
  failures.post = scenario.name === "announcement failure";
  await handlers.verifyMembership();
  const secret = "test".repeat(8);
  const listener = await startActionListener({ secret, port: 0, host: "127.0.0.1" }, {
    now: () => now, startedAt: now - 5000, checkMember: handlers.checkMember,
    readBalance: engine.readBalance, trade: handlers.siteTrade, create: handlers.siteCreate,
  });
  context.after(() => listener[Symbol.asyncDispose]());
  const address = listener.address();
  assert.ok(address && typeof address !== "string");
  const link = (question: string, outcome: string) => ({ marketId: engine.act("UADMIN", { kind: "create", question,
    criteria: "Official record", closeAt: now + 60_000, decideAt: now + 120_000 }).id, outcome });
  const condition = scenario.name === "condition" ? link("Will the office budget pass?", "YES") : undefined;
  const legs = scenario.name === "parlay" ? [link("Will the office budget pass?", "YES"), link("Will the train run on time?", "NO")] : undefined;
  const payload = {
    kind: "create", actorId: "UCREATOR", requestId: randomUUID(), at: now,
    question: "Will it snow?", criteria: "Official record", closeAt: now + 60_000, decideAt: now + 120_000,
    marketKind: "binary", choices: [], excludedIds: ["UOTHER"], ...scenario.fields,
    ...(condition && { condition }),
    ...(legs && { legs }),
  };
  const body = JSON.stringify(payload);
  const key = Buffer.from(hkdfSync("sha256", secret, "", "monyo action channel v1", 32));
  const headers = new Headers({ "Content-Type": "application/json" });
  const send = () => fetch(`http://127.0.0.1:${address.port}/action`, { method: "POST", body, headers });
  if (scenario.name === "unsigned") {
    const unsigned = await send();
    assert.equal(unsigned.status, 401);
    assert.equal((await unsigned.json()).text, scenario.text);
    assert.equal(posts.length, 0);
  }
  headers.set("X-Action-Signature", createHmac("sha256", key).update("v1\nPOST\n/action\n").update(body).digest("hex"));
  const response = await send();
  assert.equal(response.status, scenario.name === "unsigned" ? 200 : scenario.status);
  const result = await response.json();
  if (scenario.name === "unsigned") return;
  if (scenario.skipped) assert.deepEqual(logs, [`market-on-market check skipped: ${scenario.skipped}`]);
  if (scenario.status === 200) {
    if (scenario.name === "YES/NO") {
      const { question, criteria, closeAt, decideAt, choices, excludedIds } = payload;
      const digest = requestDigest(payload.actorId, { kind: "create", question, criteria, closeAt, decideAt, marketKind: "binary", choices, excludedIds });
      assert.equal(parseState(readFileSync(join(options.dataDir, "state.json"))).interactions[`site:create:${payload.requestId}`].digest, digest);
    }
    if (condition || scenario.name === "YES/NO") {
      assert.equal(judgeState, `Market question: ${payload.question} Resolution: ${payload.criteria}${condition ? '\nOnly counts if this market resolves "YES": "Will the office budget pass?"' : ""}`);
    }
    const market = engine.readMarket(result.marketId);
    if (condition) assert.deepEqual(market.condition, condition);
    else assert(!Object.hasOwn(market, "condition"));
    assert.equal(market.kind, scenario.fields.marketKind === "choice" ? "choice" : undefined);
    assert.deepEqual(market.excludedIds, ["UOTHER"]);
    assert.equal(market.creatorWontBet, scenario.fields.creatorWontBet);
    assert.equal(result.announcementFailed, failures.post);
    assert.deepEqual(posts.map(post => post.channel), failures.post ? [] : [location.channel]);
  } else {
    if (scenario.text instanceof RegExp) assert.match(result.text, scenario.text);
    else assert.equal(result.text, scenario.text);
    assert.equal(posts.length, 0);
    assert.ok(!engine.act("UCREATOR", { kind: "markets" }).some(market => market.question === payload.question));
  }
  if (scenario.name === "judge recovery") {
    judgeDown = false;
    assert.equal((await send()).status, 200);
  } else if (scenario.status === 200) {
    if (legs) {
      assert.deepEqual(engine.readMarket(result.marketId).legs, legs);
      assert.match(judgeState ?? "", /Parlay leg needs "YES": "Will the office budget pass\?"\nParlay leg needs "NO": "Will the train run on time\?"/);
      assert(judgeState?.includes(parlayCriteria()));
      const verdict = JSON.parse(readFileSync(join(options.dataDir, "taste-verdicts.jsonl"), "utf8"));
      assert.equal(verdict.conditions.length, 2);
      assert.equal(verdict.resolution, parlayCriteria());
      engine.act("UADMIN", { kind: "close", marketId: legs[0].marketId });
      assert.equal(engine.readMarket(result.marketId).status, "closed");
    }
    const replay = await send();
    assert.equal(replay.status, scenario.status);
    assert.deepEqual(await replay.json(), legs ? { ...result, revision: engine.readBalance("UCREATOR").revision } : result);
    assert.deepEqual(reminders.map(({ channel, text }) => [channel, text]), failures.post ? [] : [
      ["DCREATOR", `Remember to block anyone from betting who can change the result of ${payload.question}. You can edit Who can't bet on the market page.`],
    ]);
    assert.equal(logs.includes("Creator reminder DM failed"), failures.post);
    const changed = JSON.stringify(condition ? { ...payload, condition: { ...condition, outcome: "NO" } }
      : { ...payload, criteria: "Different criteria" });
    headers.set("X-Action-Signature", createHmac("sha256", key).update("v1\nPOST\n/action\n").update(changed).digest("hex"));
    assert.equal((await fetch(`http://127.0.0.1:${address.port}/action`, { method: "POST", body: changed, headers })).status, 409);
    assert.equal(posts.filter(post => !Object.hasOwn(post, "ts")).length, failures.post ? 0 : 1);
    if (legs) {
      await command("list", "UADMIN");
      assert.match(JSON.stringify(replies.at(-1)?.blocks), /Needs YES · pending/);
      assert.match(JSON.stringify(replies.at(-1)?.blocks), /Settle on the site/);
      await handlers.siteManage("UADMIN", randomUUID(), "digest", { kind: "resolve", marketId: legs[0].marketId, winner: "NO" });
      await transition.promise;
      assert(posts.some(post => post.text?.includes(`/markets/${legs[0].marketId}|Will the office budget pass?> · Needs YES · missed`)
        && post.text.includes("Needs NO · pending") && post.text.includes("Settles from its legs")));
    }
  }
});

test("Slack acknowledges, runs both checks concurrently, and tells the creator when refused", async context => {
  const taste = Promise.withResolvers<Response>();
  const odds = Promise.withResolvers<ModelResult>();
  const fetchTaste = context.mock.fn(() => taste.promise);
  const complete = context.mock.fn(() => odds.promise);
  const game = fixture(context, undefined, undefined, { apiKey: tasteKey, fetch: fetchTaste, askOdds: { complete } });
  const submission = game.submission("UCREATOR", location.channel, creationFields(oddsQuestion));
  const pending = game.handlers.submitCreate({ ...submission, ack: (response) => {
    assert.deepEqual([fetchTaste.mock.callCount(), complete.mock.callCount()], [0, 0]);
    return submission.ack(response);
  } });
  await new Promise<void>((resolve) => setImmediate(resolve));
  const starts = [fetchTaste.mock.callCount(), complete.mock.callCount()];
  odds.resolve({ kind: "ok", text: "yes" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  const earlyReply = game.replies.length;
  taste.resolve(decision());
  await pending;
  assert.deepEqual([starts, earlyReply], [[1, 1], 0]);
  assert.deepEqual([game.engine.act("UCREATOR", { kind: "markets" }), game.posts], [[], []]);
  assert.deepEqual(game.replies, [{ text: oddsRefusal, blocks: undefined }]);
});

for (const origin of ["https://markets.example.com", undefined]) test(`Slack voids dependents ${origin ? "after site settlement, even when a post update fails" : "after Slack settlement when the site origin is unset"}`, { timeout: 20_000 }, async context => {
  const delivered = Promise.withResolvers<void>();
  const game = fixture(context, undefined, undefined, undefined, undefined, [],
    post => { if (post.text?.startsWith("Condition not met")) delivered.resolve(); }, undefined, origin);
  const terms = { kind: "create", question: "Will it rain?", criteria: "Official record",
    closeAt: now + 60_000, decideAt: now + 120_000 } as const;
  const parent = game.engine.act("UCREATOR", terms);
  const condition = { marketId: parent.id, outcome: "YES" };
  const children = ["Fog?", "Snow?", "Hail?"].map(question => game.engine.act("UCREATOR", { ...terms, question, condition }));
  game.engine.act("UCREATOR", { kind: "post", marketId: children[0].id, channel: location.channel, ts: "1.001" });
  game.engine.act("UCREATOR", { kind: "post", marketId: children[1].id, channel: location.channel, ts: "1.002" });
  game.engine.act("UCREATOR", { kind: "close", marketId: parent.id });
  await game.command("list", "UADMIN");
  const { blocks } = game.replies.at(-1) ?? {};
  if (origin) assert.match(JSON.stringify(blocks), /Settle on the site/);
  const controls = blocks?.find(block => block.type === "actions") as types.ActionsBlock;
  assert.deepEqual(controls.elements.map(element => element.action_id), origin ? ["market_exclude", "market_delete"]
    : ["market_resolve_yes", "market_resolve_no", "market_exclude", "market_void", "market_delete"]);
  game.failures.updateTs = "1.001";
  await game.press("UADMIN", "market_resolve_no", parent.id);
  if (origin) await game.handlers.siteManage("UADMIN", randomUUID(), "digest", { kind: "resolve", marketId: parent.id, winner: "NO" });
  await delivered.promise;
  const posts = game.posts.filter(post => !post.text?.startsWith("Will it rain?"));
  assert.deepEqual(posts.map(post => post.channel), [location.channel, location.channel]);
  const title = origin ? `<${origin}/markets/${parent.id}|Will it rain?>` : "Will it rain?";
  assert.equal(posts[0].text, `Snow?\nVoided · Condition not met\nOnly if: ${title} resolves YES`);
  assert.match(posts[1].text ?? "", /3 markets voided/);
  assert.ok(game.logs.includes("Market post update failed"));
});

function fillTrade(engine: ReturnType<typeof openEngine>, userId: string, marketId: string, side: "YES" | "NO", trade: "buy" | "sell" = "buy", amount = 100) {
  const quote = engine.act(userId, { kind: "quote", marketId, trade, side, amount });
  engine.act(userId, { kind: "confirm", quoteId: quote.id });
  return quote.shares;
}

function marketWithBettor(engine: ReturnType<typeof openEngine>, question: string, legs?: { marketId: string; outcome: string }[]) {
  const { id } = engine.act("UCREATOR", { kind: "create", question, criteria: "Official record",
    closeAt: now + 60_000, decideAt: now + 120_000, legs });
  return { id, shares: fillTrade(engine, "UPLAYER", id, "YES") };
}

for (const scenario of ["resolve", "replay", "failed DM", "default off"] as const) test(`Slack settlement DM: ${scenario}`, async context => {
  const game = fixture(context);
  const { id, shares } = marketWithBettor(game.engine, "Rain & snow?");
  fillTrade(game.engine, "UOTHER", id, "NO");
  for (const userId of scenario === "default off" ? [] : ["UPLAYER", "UOTHER"]) {
    await game.command("notify on", userId);
    assert.deepEqual(game.replies.at(-1), { response_type: "ephemeral", text: "Result DMs on." });
  }
  game.engine.act("UCREATOR", { kind: "close", marketId: id });
  game.failures.dm = scenario === "failed DM";
  await game.press("UCREATOR", "market_resolve_yes", id, "resolve-result");
  if (scenario === "replay") await game.press("UCREATOR", "market_resolve_yes", id, "resolve-result");
  assert.equal(parseState(readFileSync(join(game.options.dataDir, "state.json"))).markets[id].settlement?.status, "resolved");
  assert.deepEqual(game.posts.filter(post => post.channel.startsWith("D")).map(({ channel, text }) => [channel, text]),
    scenario === "failed DM" || scenario === "default off" ? [] : [
      ["DPLAYER", `Rain &amp; snow? resolved YES. You won ${shares} credits.`],
      ["DOTHER", "Rain &amp; snow? resolved YES. Your NO shares paid nothing."],
    ]);
  assert.equal(game.logs.includes("Market settlement DM failed"), scenario === "failed DM");
  if (scenario === "resolve") {
    await game.command("notify off", "UPLAYER");
    assert.deepEqual(game.replies.at(-1), { response_type: "ephemeral", text: "Result DMs off." });
    assert.equal(parseState(readFileSync(join(game.options.dataDir, "state.json"))).players.UPLAYER.notifications?.resultDms, false);
  }
});

test("old player snapshots load without notification settings", context => {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-legacy-notifications-"));
  const player = { balance: 1000, allowancePeriodStart: 0, bankruptcyCount: 0, bankruptcyMonth: null };
  writeFileSync(join(dataDir, "state.json"), JSON.stringify({ ...emptyState(), players: { UPLAYER: player } }));
  const restored = openEngine({ dataDir, now: () => now });
  context.after(() => { restored[Symbol.dispose](); rmSync(dataDir, { recursive: true, force: true }); });
  assert.deepEqual(restored.readBalance("UPLAYER").player, player);
});

test("an automatically resolved parlay DMs its bettor", async context => {
  const game = fixture(context);
  await game.command("notify on");
  const leg = marketWithBettor(game.engine, "First leg?");
  const other = marketWithBettor(game.engine, "Other leg?");
  marketWithBettor(game.engine, "Both legs?", [leg, other].map(({ id }) => ({ marketId: id, outcome: "YES" })));
  game.engine.act("UCREATOR", { kind: "close", marketId: leg.id });
  await game.press("UCREATOR", "market_resolve_no", leg.id);
  assert.deepEqual(game.posts.filter(post => post.channel.startsWith("D")).map(({ channel, text }) => [channel, text]),
    ["First leg?", "Both legs?"].map(question => ["DPLAYER", `${question} resolved NO. Your YES shares paid nothing.`]));
});

test("daily market uses the taste judge and posts through the market handler", async (context) => {
  let verdict = "harassment";
  const { handlers, posts, reminders, engine, failures } = fixture(context, undefined, undefined, {
    apiKey: tasteKey, fetch: async () => decision(verdict),
  });
  const action = { kind: "create", question: "Will it snow?", criteria: "Official forecast",
    closeAt: now + 86_400_000, decideAt: now + 172_800_000 } as const;
  const post = (date: string) => handlers.createDailyMarket("UBOT", `daily-market:${date}`, action);
  assert.match(await post("2026-12-03") ?? "", /coworker/);
  assert.equal(posts.length, 0);
  verdict = "ok";
  assert.equal(await post("2026-12-04"), undefined);
  assert.equal(await post("2026-12-04"), "already handled");
  assert.deepEqual(posts.map(({ channel }) => channel), [location.channel]);
  assert.deepEqual(reminders, []);
  assert.deepEqual(engine.playerIds(), []);
  failures.post = true;
  await assert.rejects(post("2026-12-05"), /Slack unavailable/);
  assert.equal(await post("2026-12-05"), "already handled");
});

test("admin grants require current Slack membership through the startup wiring", async (context) => {
  const { engine, handlers, advance } = fixture(context);
  const grant = { kind: "setAdmin", userId: "UPLAYER", enabled: true, reason: "On call", source: "site" } as const;
  const apply = () => engine.act("UADMIN", grant, "grant");
  assert.throws(apply, /channel member/);
  await handlers.verifyMembership();
  advance(60_000);
  assert.equal(await handlers.checkMember("UPLAYER"), "member");
  assert.throws(apply, /channel member/);
  await handlers.verifyMembership();
  assert.deepEqual(apply(), ["UADMIN", "UPLAYER"]);
});

test("theme status is ephemeral and only admins can change it", async (context) => {
  const { command, engine, options, replies } = fixture(context);
  const path = join(options.dataDir, "state.json");
  const optionsText = `Themes: ${themes.map(({ name }) => name).join(", ")}. Also: off, auto`;
  await command("theme");
  const initial = replies.at(-1);
  engine.act("UADMIN", { kind: "markets" }, "existing");
  await command("theme off", "UADMIN");
  const saved = readFileSync(path, "utf8");
  assert.deepEqual(replies.at(-1), { response_type: "ephemeral", text: `Theme: off (override)\n${optionsText}` });
  assert.equal(JSON.parse(saved).themeOverride, "off");
  await command("theme auto", "USTRANGER");
  assert.equal(replies.at(-1)?.text, "Only an admin can change the theme.");
  await command("theme missing", "UADMIN");
  const unknown = replies.at(-1)?.text;
  assert.equal(readFileSync(path, "utf8"), saved);
  await command("theme auto", "UADMIN");
  assert.deepEqual(replies.at(-1), initial);
  await command("theme christmas", "UADMIN");
  engine.act("UADMIN", { kind: "setTheme", selection: "valentines" }, "console-theme");
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")).interactions, { existing: { actorId: "UADMIN", action: "markets", result: [] } });
  assert.deepEqual(initial, { response_type: "ephemeral", text: `Theme: christmas (calendar)\n${optionsText}` });
  assert.equal(unknown, `Unknown theme.\n${optionsText}`);
  engine[Symbol.dispose]();
  const reopened = openEngine(options);
  context.after(() => reopened[Symbol.dispose]());
  assert.deepEqual(reopened.themeStatus(), { name: "valentines", source: "override" });
});

test("create opens a modal with the market fields", async (context) => {
  const { command, engine, errors, handlers, views, submission } = fixture(context);
  const createEvent = (name: string, eventKind: "event" | "league", endsAt: number) =>
    engine.act("UADMIN", { kind: "createEvent", eventKind, name, description: "", startsAt: now - 60_000, endsAt }, name);
  const league = createEvent("Season", "league", now + 60_000);
  await command("create");
  assert.equal(views[0].blocks.some(block => block.block_id === "eventId"), false);
  const event = createEvent("Party", "event", now + 60_000);
  createEvent("Ended", "event", now);
  await command("create");
  assert.deepEqual(views[1].blocks.map((block) => block.block_id), ["eventId", "question", "criteria", "close", "decide", "marketKind", "choices", "creatorWontBet", "excluded"]);
  const select = (views[1].blocks[0] as types.InputBlock).element as types.StaticSelect;
  assert.deepEqual(select.option_groups?.flatMap(group => group.options.map(option => option.value)), ["none", event.id]);
  assert.equal(select.initial_option?.value, "none");
  assert.equal((views[0].blocks.find((block) => block.block_id === "close") as types.InputBlock).label.text, "Betting closes");
  await handlers.submitCreate(submission("UCREATOR", location.channel, { ...creationFields("Will it ship?"), eventId: selection(league.id) }));
  assert.deepEqual(errors.at(-1), { response_action: "errors", errors: { eventId: "Markets can only be linked to events." } });
  await handlers.submitCreate(submission("UCREATOR", location.channel, { ...creationFields("Will it ship?"), eventId: selection(event.id) }));
  assert.equal(engine.act("UCREATOR", { kind: "markets" })[0]?.eventId, event.id);
});

test("Slack admins can add, list and remove moderators from legacy state", async (context) => {
  let failPage = false;
  let listCalls = 0;
  const listUsers: webApi.WebClient["users"]["list"] = async ({ cursor }) => {
    listCalls++;
    if (!cursor) return { ok: true, response_metadata: { next_cursor: "next" }, members: [
      { id: "UOTHER", real_name: " AMBIGUOUS " }, { id: "UDELETED", name: "Player One", deleted: true },
      { id: "UBOT", name: "Player One", is_bot: true }, { id: "UPLAYER", name: "error", profile: { display_name: "" } },
    ] };
    if (failPage) throw new Error("Slack rate limit");
    assert.equal(cursor, "next");
    return { ok: true, members: [{ id: "UOUTSIDE", name: "ambiguous", profile: { real_name: "PLAYER ONE" } }] };
  };
  const { command, create, engine, press, replies } = fixture(context, undefined, undefined, undefined, listUsers);
  for (const [input, actor, expected] of [
    ["moderator add <@UOUTSIDE>", "UOUTSIDE", "Only an admin can change moderators."],
    ["moderator list", "UADMIN", "No moderators yet."],
    ["moderator add <!channel>", "UADMIN", "Usage: /market moderator add @user, remove @user, or list."],
    ["moderator add @", "UADMIN", "Usage: /market moderator add @user, remove @user, or list."],
    ["moderator add @ambiguous", "UADMIN", "I couldn't find exactly one person named @ambiguous. Use their member ID."],
    ["moderator add @unknown", "UADMIN", "I couldn't find exactly one person named @unknown. Use their member ID."],
    ["moderator add @error", "UADMIN", "I couldn't find exactly one person named @error. Use their member ID."],
    ["moderator list", "UADMIN", "No moderators yet."],
    ["moderator add @Player One", "UADMIN", "Added <@UOUTSIDE> as a moderator."],
    ["moderator list", "UADMIN", "Moderators: <@UOUTSIDE>"],
  ]) {
    failPage = input === "moderator add @error";
    const before = listCalls;
    await command(input, actor);
    assert.equal(replies.at(-1)?.text, expected);
    if (input === "moderator add @") assert.equal(listCalls, before);
  }
  const { id: marketId } = await create();
  engine.act("UCREATOR", { kind: "close", marketId });
  await command("list", "UOUTSIDE");
  const controls = replies.at(-1)?.blocks?.find((block) => block.type === "actions") as types.ActionsBlock;
  assert.deepEqual(controls.elements.map((element) => (element as types.Button).action_id),
    ["market_resolve_yes", "market_resolve_no", "market_exclude", "market_void"]);
  await press("UOUTSIDE", "market_resolve_yes", marketId);
  assert.equal(engine.readMarket(marketId).status, "resolved");
  await press("UOUTSIDE", "market_void", marketId);
  assert.equal(engine.readMarket(marketId).status, "voided");
  await command("moderator remove UOUTSIDE", "UADMIN");
  assert.equal(replies.at(-1)?.text, "Removed <@UOUTSIDE> as a moderator.");
  await command("moderator list", "UADMIN");
  assert.equal(replies.at(-1)?.text, "No moderators yet.");
  await command("moderator add <@UOUTSIDE|>", "UADMIN");
  assert.equal(replies.at(-1)?.text, "Added <@UOUTSIDE> as a moderator.");
});

test("Slack admins can set and clear an announcement with one audit entry per change", async (context) => {
  const { command, engine, options, replies } = fixture(context);
  const read = () => parseState(readFileSync(join(options.dataDir, "state.json")));
  const initial = read();
  await command("announcement set Hello", "UENV");
  assert.match(replies.at(-1)?.text ?? "", /Only an admin/);
  assert.throws(() => engine.act("UENV", { kind: "setAnnouncement", text: "Hello" }), /Only an admin/);
  assert.deepEqual(read(), initial);
  const text = "🧊".repeat(200);
  await command(`announcement set   ${text}   `, "UADMIN");
  const saved = read();
  assert.match(saved.announcement?.id ?? "", /^[0-9a-f]{32}$/);
  assert.deepEqual(saved.announcement, { id: saved.announcement?.id, text, setAt: new Date(now).toISOString(), setBy: "UADMIN" });
  for (const invalid of ["", text, `${text}!`]) {
    await command(`announcement set ${invalid}`, "UADMIN");
    assert.match(replies.at(-1)?.text ?? "", /Usage|200 characters|unchanged/);
    assert.deepEqual(read(), saved);
  }
  await command("announcement clear", "UENV");
  assert.deepEqual(read(), saved);
  await command("announcement clear", "UADMIN");
  const cleared = read();
  assert.equal(cleared.announcement, undefined);
  assert.deepEqual(cleared.auditLog?.map(({ action }) => action), ["setAnnouncement", "setAnnouncement"]);
  assert.deepEqual(cleared.interactions, initial.interactions);
});

test("choice markets show prices and allow members to trade and the creator to pick a winner", async (context) => {
  const { handlers, submission, posts, press, views, errors, confirmValue, engine, command, replies } = fixture(context);
  await handlers.submitCreate(submission("UCREATOR", location.channel, {
    ...creationFields("Weather?"),
    marketKind: selection("choice"), choices: field({ value: " Rain \r\n<!channel>\r\nClear" }),
  }));
  const [market] = engine.act("UCREATOR", { kind: "markets" });
  assert.match(posts[0].text ?? "", /Rain 33\.34% · &lt;!channel&gt; 33\.33% · Clear 33\.33% · Betting closes .* ET/);
  for (const trade of ["buy", "sell"]) {
    await press("UPLAYER", `market_${trade}`, market.id);
    const view = views.at(-1) as types.ModalView;
    assert.deepEqual(((view.blocks[0] as types.InputBlock).element as types.StaticSelect).options?.map((option) => option.value),
      ["Rain", "<!channel>", "Clear"]);
    assert.equal(JSON.parse(view.private_metadata ?? "").trade, trade);
    await handlers.submitTrade(submission("UPLAYER", view.private_metadata ?? "", {
      side: selection("<!channel>"), amount: field({ value: trade === "buy" ? "100" : "1" }),
    }));
    assert.match(replies.at(-1)?.text ?? "", /&lt;!channel&gt; shares/);
    await press("UPLAYER", "market_confirm", confirmValue());
    assert.match(replies.at(-1)?.text ?? "", /^Filled \d+ &lt;!channel&gt; shares/);
  }
  for (const subcommand of ["balance", "positions", "leaderboard"]) {
    await command(subcommand);
    assert.match(replies.at(-1)?.text ?? "", /0 Rain · [1-9]\d* &lt;!channel&gt; · 0 Clear/);
  }
  await press("UCREATOR", "market_close", market.id);
  await command("list", "UCREATOR");
  const actions = replies.at(-1)?.blocks?.find((block) => block.type === "actions") as types.ActionsBlock;
  const resolve = actions.elements.find((element) => element.action_id === "market_resolve_choice") as types.Button;
  assert.ok(resolve.action_id && resolve.value);
  await press("UCREATOR", resolve.action_id, resolve.value);
  const { callback_id, private_metadata } = views.at(-1) as types.ModalView;
  assert.equal(callback_id, "market_resolve");
  assert.equal(private_metadata, market.id);
  await handlers.submitResolve(submission("UOUTSIDE", private_metadata, { winner: selection("<!channel>") }));
  assert.deepEqual(errors.at(-1), { response_action: "errors", errors: { winner: "Join <#CMARKETS> to play." } });
  engine.act("UPLAYER", { kind: "setResultDms", enabled: true });
  await handlers.submitResolve(submission("UCREATOR", private_metadata, { winner: selection("<!channel>") }));
  assert.match(posts.find(post => post.channel === "DPLAYER")?.text ?? "", /^Weather\? resolved &lt;!channel&gt;\. You won \d+ credits\.$/);
  assert.match(posts.at(-1)?.text ?? "", /Resolved: &lt;!channel&gt;/);
});

test("signed settlement pushes to opted-in devices, prunes a 410 and delivers the DM through a push failure",
  { timeout: 20_000 }, async context => {
    const origin = "https://markets.example";
    const subscriptions = ["expired", "working", "removed", "non-bettor", "push-only"].map(device => ({
      endpoint: `https://fcm.googleapis.com/wp/${device}`,
      keys: { p256dh: generateVAPIDKeys().publicKey, auth: Buffer.alloc(16, 1).toString("base64url") },
    }));
    const [expired, working, removed, nonBettor, pushOnly] = subscriptions;
    const pushes: { endpoint: string; body: string; url: string }[] = [];
    const held = Promise.withResolvers<void>();
    const { engine, handlers, posts, options, logs } = fixture(context, undefined, undefined, undefined, undefined, [],
      undefined, undefined, origin, async (subscription, payload) => {
        pushes.push({ endpoint: subscription.endpoint, ...payload });
        if (subscription.endpoint === expired.endpoint) {
          await held.promise;
          throw Object.assign(new Error("Expired subscription"), { statusCode: 410 });
        }
      });
    const secret = "test".repeat(8);
    const listener = await startActionListener({ secret, port: 0, host: "127.0.0.1" }, {
      now: () => now, startedAt: now - 5000, checkMember: handlers.checkMember, manage: handlers.siteManage,
      readBalance: engine.readBalance, trade: handlers.siteTrade,
    });
    context.after(async () => { held.resolve(); await listener[Symbol.asyncDispose](); });
    const address = listener.address();
    assert.ok(address && typeof address !== "string");
    const signed = signedAction({ secret, url: new URL(`http://127.0.0.1:${address.port}/action`) }, () => now);
    const send = (actorId: string, action: SiteManage) => signed({ ...action, actorId, requestId: randomUUID() }, context.signal);
    const { id: marketId } = engine.act("UCREATOR", { kind: "create", question: "R&D ready?", criteria: "Official record",
      closeAt: now + 60_000, decideAt: now + 120_000 });
    const shares = fillTrade(engine, "UPLAYER", marketId, "YES");
    const otherShares = fillTrade(engine, "UOTHER", marketId, "YES");
    fillTrade(engine, "UTHIRD", marketId, "YES");
    assert.equal((await send("UPLAYER", { kind: "setResultPush", ...working, endpoint: "https://localhost/push" })).status, 400);
    for (const subscription of [expired, working, removed]) {
      assert.equal((await send("UPLAYER", { kind: "setResultPush", ...subscription })).status, 200);
    }
    assert.equal((await send("UPLAYER", { kind: "setResultPush", endpoint: removed.endpoint, keys: null })).status, 200);
    assert.equal((await send("UCREATOR", { kind: "setResultPush", ...nonBettor })).status, 200);
    assert.equal((await send("UCREATOR", { kind: "setResultPush", ...pushOnly })).status, 200);
    assert.equal((await send("UOTHER", { kind: "setResultPush", ...pushOnly })).status, 200);
    assert.deepEqual(engine.readBalance("UCREATOR").player?.notifications?.resultPush, [nonBettor]);
    assert.equal((await send("UPLAYER", { kind: "setResultDms", enabled: true })).status, 200);
    engine.act("UCREATOR", { kind: "close", marketId });
    const resolve = { kind: "resolve", marketId, winner: "YES", actorId: "UCREATOR", requestId: randomUUID() };
    assert.equal((await signed(resolve, context.signal)).status, 200);
    assert.equal((await signed(resolve, context.signal)).status, 200);
    assert.equal(engine.readMarket(marketId).status, "resolved");
    const expected = (endpoint: string, amount: number) => ({
      endpoint, body: `R&D ready? resolved YES. You won ${amount} credits.`, url: `${origin}/markets/${marketId}`,
    });
    assert.deepEqual(pushes, [expected(expired.endpoint, shares), expected(working.endpoint, shares), expected(pushOnly.endpoint, otherShares)]);
    assert.deepEqual(posts.filter(post => post.channel.startsWith("D")).map(post => post.text),
      [`R&amp;D ready? resolved YES. You won ${shares} credits.\n<${origin}/markets/${marketId}|View market>`]);
    held.resolve();
    await new Promise(setImmediate);
    const saved = parseState(readFileSync(join(options.dataDir, "state.json")));
    assert.deepEqual(saved.players.UPLAYER.notifications, { resultDms: true, resultPush: [working] });
    assert.ok(logs.includes("Market settlement push failed"));
  });

test("private personal views include the credits line and permanent bankruptcy count", async (context) => {
  const { command, replies } = fixture(context);
  await command("bankrupt");
  for (const subcommand of ["balance", "positions", "leaderboard"]) {
    await command(subcommand);
    const reply = replies.at(-1);
    assert.equal(reply?.response_type, "ephemeral");
    assert.match(reply.text ?? "", /Play credits\. Can never be redeemed \(maybe\)\./);
    assert.doesNotMatch(reply.text ?? "", /\$/);
    if (subcommand !== "positions") assert.match(reply.text ?? "", /Bankruptcies: 1/);
  }
});

test("Slack quotes and fills show the fee and net on a buy that cancels pairs", async (context) => {
  const { create, quote, press, posts, replies, engine, handlers, submission, confirmValue } =
    fixture(context, undefined, undefined, { apiKey: tasteKey, fetch: async () => decision(), buyFeeBasisPoints: 200 });
  const market = await create();
  await press("UPLAYER", "market_confirm", await quote("UPLAYER", market.id));
  const yes = engine.act("UPLAYER", { kind: "market", marketId: market.id }).priceBasisPoints.YES / 100;
  assert.ok(posts.at(-1)?.text?.includes(`YES ${yes}%`));
  assert.match(posts.at(-1)?.text ?? "", /Betting closes .* ET/);
  await handlers.submitTrade(submission("UPLAYER", JSON.stringify({ marketId: market.id, trade: "buy", channel: location.channel }), {
    side: selection("NO"), amount: field({ value: "10" }),
  }));
  const receipt = /\nShare cost: 10 credits\nFee: 1 credit\nTotal: 11 credits\n44 YES \+ 44 NO cancel for 44 credits back\nNet: \+33 credits$/;
  assert.match(replies.at(-1)?.text ?? "", new RegExp(`^44 NO shares · 11 credits · [^\\n]+${receipt.source}`));
  await press("UPLAYER", "market_confirm", confirmValue());
  assert.match(replies.at(-1)?.text ?? "", new RegExp(`^Filled 44 NO shares · 11 credits\\.${receipt.source}`));
});

test("website trades fill like Slack trades and replay stored results", async (context) => {
  const { create, engine, handlers, options, posts, press, quote } = fixture(context);
  const send = (action: SiteTrade, actorId = "UPLAYER", requestId = randomUUID()) => handlers.siteTrade(actorId, requestId,
    requestDigest(actorId, action), action) as { status: number; body?: { kind: string; text: string; balance: number; quote: Quote } };
  const buy = { kind: "quote", marketId: (await create()).id, trade: "buy", side: "YES", amount: 100 } as const;
  const quoted = send(buy).body;
  await press("UOTHER", "market_confirm", await quote("UOTHER", buy.marketId));
  const requoted = send({ kind: "confirm", quoteId: quoted?.quote.id ?? "" }).body;
  const [fill, fillId, postCount, path] = [{ kind: "confirm", quoteId: requoted?.quote.id ?? "" } as const, randomUUID(), posts.length, join(options.dataDir, "state.json")];
  const filled = send(fill, "UPLAYER", fillId);
  assert.deepEqual([quoted?.kind, requoted?.kind, filled.status, filled.body?.kind, filled.body?.balance], ["quoted", "requoted", 200, "filled", 900]);
  await handlers.syncPost("UPLAYER", buy.marketId);
  const saved = readFileSync(path);
  assert.equal(parseState(saved).markets[buy.marketId].positions.UPLAYER.shares.YES, filled.body?.quote.shares);
  assert.deepEqual([send(fill, "UPLAYER", fillId), readFileSync(path), await handlers.syncPost("UPLAYER", buy.marketId), posts.length], [{ ...filled, replayed: true }, saved, undefined, postCount + 3]);
  engine.act("UCREATOR", { kind: "exclude", marketId: buy.marketId, excludedIds: ["UOTHER"] });
  const refusals = [send({ ...fill, quoteId: randomUUID() }, "UPLAYER", fillId),
    send({ ...buy, trade: "sell", amount: (filled.body?.quote.shares ?? 0) + 1 }), send(buy, "UOTHER")];
  engine.act("UCREATOR", { kind: "close", marketId: buy.marketId });
  assert.deepEqual([...refusals, send(buy)].map(({ status, body }) => body ? `${status} ${body.text}` : status), [409,
    "422 Sell requires a positive share count you hold", "422 You can't bet on this market.", "422 Market is not open"]);
  assert.throws(() => engine.siteTrade("UPLAYER", randomUUID(), "0".repeat(64), null as never), TypeError);
});

test("moved price offers a fresh quote that can be confirmed", async (context) => {
  const { create, quote, press, replies, confirmValue, engine } = fixture(context);
  const market = await create();
  const original = await quote("UPLAYER", market.id);
  await press("UOTHER", "market_confirm", await quote("UOTHER", market.id));
  await press("UPLAYER", "market_confirm", original);
  assert.match(replies.at(-1)?.text ?? "", /^Quote refreshed\./);
  assert.equal(engine.act("UPLAYER", { kind: "balance" }).balance, 1000);
  await press("UPLAYER", "market_confirm", confirmValue());
  assert.match(replies.at(-1)?.text ?? "", /^Filled /);
});

test("voided post has a tombstone and no buttons", async (context) => {
  const { create, press, posts, engine } = fixture(context);
  await press("UADMIN", "market_void", (await create()).id);
  assert.match(posts.at(-1)?.text ?? "", /Voided/);
  assert.deepEqual(posts.at(-1)?.blocks?.map((block) => block.type), ["section"]);
  const withExclusions = marketPost({ ...engine.act("UADMIN", { kind: "markets" })[0], excludedIds: ["UPLAYER"] });
  assert.deepEqual(withExclusions.blocks.map((block) => block.type), ["section"]);
});

test("a user-written channel mention is escaped in the market post", async (context) => {
  const { create, posts } = fixture(context);
  await create("Ship & announce <!channel>?");
  assert.match(posts[0].text ?? "", /Ship &amp; announce &lt;!channel&gt;\?/);
});

test("a past close time is refused on the close field", async (context) => {
  const { create, errors } = fixture(context);
  assert.equal(await create("Will it ship?", now / 1000 - 60), undefined);
  assert.deepEqual(errors, [{
    response_action: "errors", errors: { close: "Betting must close in the future." },
  }]);
});

test("Decided by refuses earlier times and accepts the closing time", async (context) => {
  const { engine, handlers, submission, errors, posts } = fixture(context);
  const close = now / 1000 + 3600;
  const submit = (decide: number) => handlers.submitCreate(submission("UCREATOR", location.channel, creationFields("Will it ship?", close, decide)));
  await submit(close - 1);
  assert.deepEqual(errors[0], { response_action: "errors", errors: { decide: "Decided by must be at or after betting closes." } });
  assert.deepEqual(engine.act("UCREATOR", { kind: "markets" }), []);
  assert.equal(posts.length, 0);
  await submit(close);
  assert.equal(engine.act("UCREATOR", { kind: "markets" })[0]?.decideAt, "2026-12-03T16:00:00.000Z");
  assert.match(posts[0]?.text ?? "", /Decided by Dec 3, 2026, 11:00 AM ET/);
});

test("bankruptcy is announced in the market channel with the count", async (context) => {
  const { command, posts } = fixture(context);
  await command("bankrupt");
  assert.match(`${posts[0].channel} ${posts[0].text}`, /CMARKETS <@UPLAYER>.*Bankruptcy count: 1/);
});

test("bankruptcy DMs each reviewer once about a same-market payout capped at the player's loss", async context => {
  const { command, create, engine, posts, atMinute } = fixture(context, undefined, undefined, undefined, undefined, ["UADMIN", "UMOD"]);
  const { id: marketId } = await create("Will it ship?", (now + 9 * 86_400_000) / 1000);
  const buy = (actorId: string, side: "YES" | "NO", amount: number) => {
    const quote = engine.act(actorId, { kind: "quote", marketId, trade: "buy", side, amount });
    engine.act(actorId, { kind: "confirm", quoteId: quote.id });
    return quote;
  };
  const winnerShares = [...Array<number>(9).fill(100), 90]
    .reduce((total, budget) => total + buy("UMOD", "NO", budget).shares, 0);
  assert.ok(winnerShares > 1029);
  atMinute(8 * 24 * 60);
  engine.act("UPLAYER", { kind: "balance" });
  engine.act("UADMIN", { kind: "adjustBalance", playerId: "UPLAYER", delta: 41, reason: "Balance correction", source: "site" }, "credit");
  for (const budget of [...Array<number>(10).fill(100), 29]) buy("UPLAYER", "YES", budget);
  engine.act("UCREATOR", { kind: "close", marketId });
  engine.act("UCREATOR", { kind: "resolve", marketId, winner: "NO" });
  await command("bankrupt");
  const text = "<@UPLAYER> went bankrupt (12 credits left). Biggest trade partners this week: <@UMOD> +1,029.";
  assert.deepEqual(posts.filter(post => post.channel.startsWith("D")), [{ channel: "DADMIN", text }, { channel: "DMOD", text }]);
});

test("trade undo DMs report each player's signed balance change", async context => {
  const { handlers, posts } = fixture(context);
  await handlers.notifyTradeUndo({ startAt: new Date(now).toISOString(), endAt: new Date(now + 60_000).toISOString() },
    "Will it ship?", new Map([["UADMIN", 1250], ["UMOD", -75]]));
  const intro = "An admin or moderator undid your trades on Will it ship? from Dec 3, 10:00:00 AM to Dec 3, 10:01:00 AM ET.";
  assert.deepEqual(posts.map(({ channel, text }) => [channel, text]), [
    ["DADMIN", `${intro} Your balance changed by +1,250; bet again if you like.`],
    ["DMOD", `${intro} Your balance changed by -75; bet again if you like.`],
  ]);
});

test("Slack site origin is optional and must be an HTTPS origin when set", (context) => {
  const env = startupEnv(fixture(context).options.dataDir);
  assert.equal(slackConfig(env).siteOrigin, undefined);
  for (const origin of ["http://x", "https://x/path", ""]) {
    assert.throws(() => slackConfig({ ...env, SITE_ORIGIN: origin }), { message: "SITE_ORIGIN must be an HTTPS origin" });
  }
});

test("market posts link to the site only with an origin and a non-voided market", async (context) => {
  const origin = "https://monyo-markets.example";
  const market = { ...await fixture(context).create(), id: "market/one" };
  const link = "<https://monyo-markets.example/markets/market%2Fone|Open on the site>";
  const post = marketPost(market, origin);
  assert.ok(post.text.includes(link));
  assert.ok((post.blocks[0] as types.SectionBlock).text?.text.includes(link));
  assert.ok(!marketPost(market).text.includes("Open on the site"));
  assert.ok(!marketPost({ ...market, status: "voided" }, origin).text.includes("Open on the site"));
});

test("missing admin IDs refuse startup by name", async () => {
  await assert.rejects(startSlack({ SLACK_BOT_TOKEN: "token", SLACK_APP_TOKEN: "app", MARKET_CHANNEL_ID: "channel" }), /ADMIN_USER_IDS/);
});

test("a token-shaped admin entry is rejected without echoing it", (context) => {
  const { options } = fixture(context);
  const pastedToken = "xoxb-fake-test-token";
  assert.throws(() => slackConfig({ ...startupEnv(options.dataDir), ADMIN_USER_IDS: `UADMIN,${pastedToken}` }),
    { message: "Invalid ADMIN_USER_IDS entry at position 2" });
  assert.throws(() => parseState(Buffer.from(JSON.stringify({ ...emptyState(), admins: [pastedToken] }))),
    { message: "Invalid state field: admins" });
});

test("market post reference survives reopening the engine", async (context) => {
  const { create, engine, options } = fixture(context);
  const market = await create();
  engine[Symbol.dispose]();
  const reopened = openEngine(options);
  context.after(() => reopened[Symbol.dispose]());
  const restored = reopened.act("UCREATOR", { kind: "market", marketId: market.id });
  assert.deepEqual([restored.post, restored.decideAt], [location, "2026-12-03T17:00:00.000Z"]);
});

test("Slack lists settlement controls for a creator who traded only when they are the sole staff member", async context => {
  const market = { ...await fixture(context).create(), creatorHasBet: true, status: "closed" } as const;
  const controls = (moderators: string[]) => marketList([market], "UCREATOR", true, 0, false, undefined, { admins: ["UCREATOR"], moderators })
    .blocks?.flatMap(block => block.type === "actions" ? block.elements.map(element => element.action_id) : []);
  assert.deepEqual(controls(["UOTHER"]), ["market_exclude", "market_delete"]);
  assert.deepEqual(controls([]), ["market_resolve_yes", "market_resolve_no", "market_exclude", "market_void", "market_delete"]);
});

test("middle list page uses distinct navigation IDs", async (context) => {
  const market = await fixture(context).create();
  const navigation = marketList(Array(31).fill(market), "UPLAYER", false, 1).blocks?.at(-1) as types.ActionsBlock;
  assert.equal(new Set(navigation.elements.map((element) => element.action_id)).size, 2);
});

test("escaped modal text fits Slack sections in posts and lists", async (context) => {
  const market = { ...await fixture(context).create(), question: "&".repeat(250), criteria: "&".repeat(500) };
  for (const { blocks } of [marketPost(market), marketList([market], "UPLAYER", false, 0)]) {
    const sections = blocks?.filter((block) => block.type === "section") as types.SectionBlock[];
    assert.ok(sections.every((section) => (section.text?.text.length ?? Infinity) <= 3000));
    assert.ok(sections.some((section) => section.text?.text.includes("&amp;".repeat(500))));
  }
});

test("a later sync announces a market whose first post failed", async (context) => {
  const { create, press, engine, failures } = fixture(context);
  failures.post = true;
  const market = await create();
  failures.post = false;
  await press("UCREATOR", "market_close", market.id);
  assert.deepEqual(engine.act("UCREATOR", { kind: "market", marketId: market.id }).post, location);
});

for (const delivery of ["post", "dm"] as const) test(`bankruptcy reset persists when ${delivery} delivery fails`, async context => {
  const { command, replies, failures, logs, engine } = fixture(context);
  failures[delivery] = true;
  await command("bankrupt");
  assert.equal(engine.readBalance("UPLAYER").player?.balance, 500);
  assert.equal(replies.at(-1)?.text, "Balance reset to 500 credits.");
  assert.ok(logs.includes(delivery === "post" ? "Bankruptcy announcement failed" : "Bankruptcy DM delivery failed"));
});

for (const membershipFailure of [false, true]) test(`${membershipFailure ? "Slack membership startup failure" : "Bolt initialization failure"} stops startup by name before Socket Mode`, async (context) => {
  const { options } = fixture(context);
  context.mock.method(webApi.WebClient.prototype, "apiCall", async () => ({ ok: false, error: "missing_scope" }));
  context.mock.method(App.prototype, "init", membershipFailure ? noop : async () => { throw new Error("invalid_auth"); });
  context.mock.method(App.prototype, "start", async () => { throw new Error("Socket Mode started"); });
  const env = startupEnv(mkdtempSync(join(options.dataDir, "startup-")));
  await assert.rejects(startSlack(env), membershipFailure ? /Slack channel membership initialization failed: missing_scope.*groups:read.*channels:read.*reinstall.*invite the bot/ : /Slack initialization failed: invalid_auth/);
});

test("a league due at startup posts once after Socket Mode starts", async context => {
  const { engine, options, atMinute } = fixture(context);
  const league = engine.act("UADMIN", { kind: "createEvent", eventKind: "league", name: "December", description: "", startsAt: now, endsAt: now + 60_000 });
  engine[Symbol.dispose]();
  atMinute((leagueDeadline(league) - now) / 60_000);
  const saved = () => parseState(readFileSync(join(options.dataDir, "state.json"))).events![league.id];
  const api = context.mock.method(webApi.WebClient.prototype, "apiCall", async () => ({ ok: true, ...location, members: channelMembers }));
  const posts = () => api.mock.calls.filter(({ arguments: [method] }) => method === "chat.postMessage").length;
  context.mock.method(App.prototype, "init", noop);
  context.mock.method(App.prototype, "stop", noop);
  context.mock.method(process, "exit", () => undefined as never);
  const startSocket = context.mock.method(App.prototype, "start", async () => {
    assert.deepEqual([posts(), saved().podium?.attemptedAt], [0, undefined]);
  });
  startSocket.mock.mockImplementationOnce(async () => { throw new Error("Socket Mode failed"); });
  const env = startupEnv(options.dataDir);
  await assert.rejects(startSlack(env, options.now), /Socket Mode failed/);
  assert.deepEqual([saved().snapshot?.incomplete, saved().podium?.attemptedAt, posts()], [false, undefined, 0]);
  await startSlack(env, options.now);
  const shutdown = process.listeners("SIGTERM").at(-1);
  assert.ok(shutdown);
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.off(signal, shutdown);
  await Reflect.apply(shutdown, undefined, []);
  assert.deepEqual([posts(), saved().podium?.post], [1, location]);
});

test("Bolt starts despite an occupied action port and a failed daily identity lookup", async (context) => {
  const { options } = fixture(context);
  const server = createServer().listen(0);
  context.after(() => server[Symbol.asyncDispose]());
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  const listed = Promise.withResolvers<void>();
  const paused = Promise.withResolvers<void>();
  context.mock.method(console, "warn", (message: string) => { if (message.startsWith("Daily markets paused")) paused.resolve(); });
  let attempts = 0;
  const api = context.mock.method(webApi.WebClient.prototype, "apiCall", async (method: string) => {
    if (method === "auth.test" && ++attempts === 1) throw new Error("rate limited");
    if (method === "users.conversations") listed.resolve();
    return { ok: true, members: channelMembers, user_id: "UBOT" };
  });
  context.mock.method(App.prototype, "init", noop);
  const start = context.mock.method(App.prototype, "start", noop);
  const stop = context.mock.method(App.prototype, "stop", noop);
  const exit = context.mock.method(process, "exit", () => undefined as never);
  const log = context.mock.method(console, "error", () => {});
  const env = { ...startupEnv(join(options.dataDir, "occupied")), ACTION_PORT: String(address.port), ACTION_SECRET: "test".repeat(8) };
  context.mock.timers.enable({ apis: ["setTimeout"] });
  await startSlack({ ...env, DAILY_MARKET: "dry", MODEL_HELPER_TOKEN: "test" }, options.now);
  const shutdown = process.listeners("SIGTERM").at(-1);
  assert(shutdown);
  context.after(() => { process.off("SIGTERM", shutdown); process.off("SIGINT", shutdown); });
  assert.equal(start.mock.callCount(), 1);
  assert.ok(log.mock.calls.some(({ arguments: [message] }) => message === "Action listener unavailable. Slack will start."));
  assert.ok(!api.mock.calls.some(({ arguments: [method] }) => method === "users.conversations"));
  await paused.promise;
  context.mock.timers.tick(5_000);
  await listed.promise;
  await Reflect.apply(shutdown, undefined, []);
  assert.equal(stop.mock.callCount(), 1);
  assert.deepEqual(exit.mock.calls[0]?.arguments, [undefined]);
});

test("Bolt modal replay with a new trigger keeps one market", async (context) => {
  const { options } = fixture(context);
  const request = context.mock.method(globalThis, "fetch", async () => decision("offensive"));
  request.mock.mockImplementationOnce(async () => decision());
  const failOnce = new Set(["chat.postMessage", "views.update"]);
  const api = context.mock.method(webApi.WebClient.prototype, "apiCall", async (method: string) => {
    if (failOnce.delete(method)) throw new Error("Slack unavailable");
    return { ok: true, ...location, members: channelMembers };
  });
  const ack = context.mock.fn<(response: ViewUpdateResponseAction) => Promise<void>>(noop);
  const views = context.mock.method(App.prototype, "view");
  const dataDir = mkdtempSync(join(options.dataDir, "replay-"));
  context.mock.method(App.prototype, "start", async () => {
    const listener = views.mock.calls.find(({ arguments: [name] }) => String(name) === "market_create")?.arguments[1];
    assert.ok(listener);
    const view = { id: "VREPLAY", hash: "submitted", private_metadata: location.channel, state: { values: creationFields("Replay?") } };
    for (const trigger_id of ["trigger-original", "trigger-replay", "trigger-repeat"]) {
      await Reflect.apply(listener, undefined, [{ body: { user: { id: "UCREATOR" }, trigger_id }, view, ack }]);
    }
    throw new Error("Test socket stopped");
  });
  await assert.rejects(startSlack({ ...startupEnv(dataDir), LIQUID_API_KEY: tasteKey }, options.now), /Test socket stopped/);
  assert.equal(request.mock.callCount(), 1);
  assert.deepEqual(ack.mock.calls.map(({ arguments: [response] }) => viewText(response.view)), ["Checking...", "Market posted.", "Market posted."]);
  const delivery = api.mock.calls.map(({ arguments: args }) => args).filter(([method]) => method.startsWith("chat.") || method === "views.update");
  assert.deepEqual(delivery.map(([method]) => method), ["chat.postMessage", "views.update", "chat.postEphemeral", "chat.postEphemeral", "chat.postMessage", "chat.update"]);
  assert.partialDeepStrictEqual(delivery[3][1], { channel: location.channel, user: "UCREATOR", text: "Market posted." });
  assert.equal(readFileSync(join(dataDir, "taste-verdicts.jsonl"), "utf8").trimEnd().split("\n").length, 1);
  const reopened = openEngine({ ...options, dataDir });
  context.after(() => reopened[Symbol.dispose]());
  assert.equal(reopened.act("UCREATOR", { kind: "markets" }).length, 1);
});

test("a corrected create on the restored view gets a fresh verdict", async (context) => {
  const request = context.mock.fn<typeof fetch>(async () => decision());
  request.mock.mockImplementationOnce(async () => decision("offensive"));
  const { submission, handlers, errors, updates, engine } = fixture(context, undefined, undefined, { apiKey: tasteKey, fetch: request });
  const input = submission("UCREATOR", location.channel, creationFields("Original question?"));
  await handlers.submitCreate(input);
  await handlers.submitCreate(input);
  await handlers.submitCreate({ ...input, view: { ...input.view, hash: "restored", state: { values: creationFields("Corrected question?") } } });
  engine.recordCreateRefusal(input.actorId, `${input.interactionId}:${input.view.hash}`, "Old refusal");
  await handlers.submitCreate(input);
  assert.equal(request.mock.callCount(), 2);
  assert.deepEqual([errors[1], errors[3]], updates.map(({ view }) => ({ response_action: "update", view })));
  assert.deepEqual(updates.map(({ view }) => viewText(view)), ["Markets can't include sexual, hateful, discriminatory or graphic content. Try rewording it.", "Market posted."]);
});

test("a refused Slack create restores the form when live events cannot be read", async context => {
  const { engine, handlers, submission, errors, updates } = fixture(context, undefined, undefined,
    { apiKey: tasteKey, fetch: async () => decision("offensive") });
  const read = context.mock.method(engine, "readLiveEvents", () => { throw new UnconfirmedSaveError("State save unconfirmed"); });
  await handlers.submitCreate(submission("UCREATOR", location.channel, creationFields("Original draft question?")));
  assert.equal(read.mock.callCount(), 1);
  assert.equal(viewText((errors[0] as ViewUpdateResponseAction).view), "Checking...");
  assert.match(viewText(updates[0]?.view) ?? "", /graphic content/);
  const question = updates[0].view.blocks.find(block => block.block_id === "question") as types.InputBlock;
  assert.equal((question.element as types.PlainTextInput).initial_value, "Original draft question?");
});

test("create refusals retain the newest 200 and clear when their view commits", (context) => {
  const { engine, options } = fixture(context);
  const savedIds = () => Object.keys(parseState(readFileSync(join(options.dataDir, "state.json"))).interactions);
  engine.act("UCREATOR", { kind: "balance" }, "saved");
  const ids = [...Array.from({ length: 200 }, (_, index) => `view:${index}`), "viewer:other"];
  for (const id of ids) engine.recordCreateRefusal("UCREATOR", id, "Try again.");
  assert.deepEqual(savedIds(), ["saved", ...ids.slice(1)]);
  engine.act("UCREATOR", { kind: "create", question: "Will it ship?", criteria: "Release published", closeAt: now + 60_000, decideAt: now + 120_000 }, "view");
  assert.deepEqual(savedIds(), ["saved", "viewer:other", "view"]);
});

test("a refused exclusion press leaves state unchanged", async (context) => {
  const { create, press, options, replies, advance } = fixture(context);
  const { id } = await create();
  const path = join(options.dataDir, "state.json");
  const before = readFileSync(path);
  advance(60_000);
  await press("UOUTSIDE", "market_exclude", id);
  assert.match(replies.at(-1)?.text ?? "", /Only the creator, an admin, or a moderator/);
  assert.deepEqual(readFileSync(path), before);
});

for (const [name, entry, actor, pages] of [
  ["non-member command is refused", "balance", "UOUTSIDE", 1],
  ["non-member confirm press is refused", "press", "UOUTSIDE", 1],
  ["non-member create submission is refused", "question", "UOUTSIDE", 1],
  ["non-member trade submission is refused", "amount", "UOUTSIDE", 1],
  ["non-member exclusion submission is refused", "excluded", "UOUTSIDE", 1],
  ["member command reaches the engine until cache expiry", "balance", "UPLAYER", 1],
  ["admin outside the channel skips lookup", "balance", "UADMIN", 0],
  ["failed membership read refuses", "failed", "UPLAYER", 1],
  ["membership includes the second page", "balance", "UPLAYER", 2],
  ["hung trade membership read gives one field-error ack", "amount", "UPLAYER", 1],
  ["cold cache opens create without a membership read", "create", "UPLAYER", 0],
] as const) test(name, async (context) => {
  const hung = entry === "amount" && actor === "UPLAYER";
  const failure = entry === "failed" || hung;
  const schedule = context.mock.fn<NonNullable<Parameters<typeof marketHandlers>[0]["schedule"]>>(() => undefined);
  let acksAtLookup: number | undefined;
  const lookup = context.mock.fn<webApi.WebClient["conversations"]["members"]>(async ({ cursor }) => {
    acksAtLookup = ack.mock.callCount();
    if (hung) return new Promise(() => {});
    if (failure) return { ok: false, error: "missing_scope" };
    if (pages === 2 && !cursor) return { ok: true, members: [], response_metadata: { next_cursor: "next" } };
    return { ok: true, members: channelMembers };
  });
  const { ack, command, press, handlers, submission, engine, views, replies, errors, advance } = fixture(context, lookup, schedule);
  const act = context.mock.method(engine, "act");
  const allowed = entry === "balance" && actor !== "UOUTSIDE";
  const refusal = failure ? "Couldn't check channel membership. Try again." : "Join <#CMARKETS> to play.";
  if (entry === "press") await press(actor, "market_confirm", "quote");
  else if (entry === "question") await handlers.submitCreate(submission(actor, location.channel, creationFields("Will it ship?")));
  else if (entry === "excluded") await handlers.submitExclude(submission(actor, "market", {}));
  else if (entry === "amount") {
    const submitted = handlers.submitTrade(submission(actor, JSON.stringify({ trade: "buy", marketId: "market", channel: location.channel }), { side: selection("YES"), amount: field({ value: "100" }) }));
    if (hung) { const [expire, delay] = schedule.mock.calls[0]?.arguments ?? []; assert.equal(delay, 2_000); expire?.(); }
    await submitted;
  } else await command(entry === "create" ? "create" : "balance", actor);
  if (entry === "press" || (entry === "balance" && actor === "UOUTSIDE")) assert.equal(acksAtLookup, 1);
  assert.equal(act.mock.callCount(), Number(allowed));
  if (entry === "create") {
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(views.length, 1);
  } else if (entry === "question" || entry === "amount" || entry === "excluded")
    assert.deepEqual(errors, [{ response_action: "errors", errors: { [entry]: refusal } }]);
  else assert.deepEqual([replies[0]?.response_type, replies[0]?.text?.split("\n")[0]], ["ephemeral", allowed ? "Balance: 1000 credits · Bankruptcies: 0" : refusal]);
  assert.deepEqual(lookup.mock.calls.map(({ arguments: [request] }) => request.cursor), [[], [undefined], [undefined, "next"]][pages]);
  if (entry === "failed") { await command("balance", actor); assert.equal(lookup.mock.callCount(), 2); }
  if (allowed && pages === 1) {
    lookup.mock.mockImplementation(async () => ({ ok: true, members: [] }));
    advance(59_999); await command("balance", actor);
    assert.equal(lookup.mock.callCount(), 1); advance(1);
    await command("balance", actor);
    assert.equal(replies.at(-1)?.text, "Join <#CMARKETS> to play.");
  }
});

function startupEnv(dataDir: string) {
  return { SLACK_BOT_TOKEN: "xoxb-test", SLACK_APP_TOKEN: "xapp-test", MARKET_CHANNEL_ID: location.channel,
    ADMIN_USER_IDS: "UADMIN", DATA_DIR: dataDir };
}

const field = (value: Partial<ViewStateValue>) => ({ value: { type: "test", ...value } });
const selection = (value: string) => field({ selected_option: { text: { type: "plain_text", text: value }, value } });
const creationFields = (question: string, closeAtSeconds = now / 1000 + 3600, decideAtSeconds = closeAtSeconds + 3600) => ({
  question: field({ value: question }), criteria: field({ value: "Release published" }),
  close: field({ selected_date_time: closeAtSeconds }),
  decide: field({ selected_date_time: decideAtSeconds }),
});

const paused = "Market creation is paused for a moment. Try again shortly.";

test("taste refusals keep the modal open and three within the window time out just the creator", async (context) => {
  let choice = "confidential";
  const request = context.mock.fn<typeof fetch>(async () => decision(choice));
  const { create, handlers, submission, updates, options, advance, posts } = fixture(context, undefined, undefined, { apiKey: tasteKey, fetch: request });
  assert.equal(await create("First question?"), undefined);
  advance(15 * 60_000);
  choice = "harassment";
  assert.equal(await create("Harassment?"), undefined);
  choice = "offensive";
  assert.equal(await create("Offensive?"), undefined);
  choice = "confidential";
  assert.equal(await create("Confidential?"), undefined);
  assert.deepEqual(updates.map(({ view }) => viewText(view)), ["Markets can't bet on confidential company matters like layoffs, salaries or legal cases. Try another topic.", "Markets can't bet on a coworker's personal life, health, job or relationships. Try a question about an event instead.",
    "Markets can't include sexual, hateful, discriminatory or graphic content. Try rewording it.", "Try again in 15 minutes."]);
  const audit = parseState(readFileSync(join(options.dataDir, "state.json"))).auditLog;
  assert.deepEqual(audit?.filter(isKnownAuditEntry).map(({ action, reason, changes, adminId }) => [action, reason, changes[0].after, adminId]),
    [["confidential", "Confidential?"], ["offensive", "Offensive?"], ["harassment", "Harassment?"], ["confidential", "First question?"]]
      .map(([category, question]) => ["tasteRefusal", category, question, "UTASTEJUDGE"]));
  choice = "ok";
  advance(15 * 60_000 - 1);
  assert.equal(await create(), undefined);
  assert.equal(viewText(updates.at(-1)?.view), "Try again in 1 minute.");
  assert.equal(request.mock.callCount(), 4);
  await handlers.submitCreate(submission("UOTHER", location.channel, creationFields("Another player?")));
  advance(1);
  await create();
  assert.deepEqual(posts.map(({ text }) => text?.split("\n")[0]), ["Another player?", "Will it ship?"]);
});

test("taste failures refuse creation and persist one down and one recovery audit entry", { timeout: 10_000 }, async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const started = Promise.withResolvers<AbortSignal>();
  const request = context.mock.fn<typeof fetch>(async (_url, options) => {
    started.resolve(options?.signal as AbortSignal);
    return new Promise(() => {});
  });
  const { handlers, submission, updates, logs, loggedErrors, options, posts, advance } = fixture(context, undefined, undefined, { apiKey: tasteKey, fetch: request });
  const submit = (question: string) => handlers.submitCreate(submission("UADMIN", location.channel, creationFields(question)));
  const pending = submit("Deadline?");
  const signal = await started.promise;
  context.mock.timers.tick(9_999);
  assert.equal(signal.aborted, false);
  advance(10_000); context.mock.timers.tick(1);
  await pending;
  assert.equal(signal.aborted, true);
  const [url, init] = request.mock.calls[0].arguments;
  assert.equal(url, "https://api.liquid.ai/decisions/v1/systemone");
  assert.equal(new Headers(init?.headers).get("Authorization"), `Bearer ${tasteKey}`);
  assert.equal(JSON.parse(String(init?.body)).state, "Market question: Deadline? Resolution: Release published");
  for (const [label, response] of [["500", new Response(null, { status: 500 })], ["422", new Response(null, { status: 422 })],
    ["malformed JSON", new Response("{")], ["unknown choice", decision("maybe")], ["missing fields", Response.json({})], ["network", undefined]] as const) {
    request.mock.mockImplementation(async () => { if (!response) throw new Error(tasteKey); return response; });
    await submit(label);
  }
  assert.deepEqual(updates.map(({ view }) => viewText(view)), Array.from({ length: 7 }, () => paused));
  assert.deepEqual(parseState(readFileSync(join(options.dataDir, "state.json"))).markets, {});
  request.mock.mockImplementation(async () => decision());
  await submit("Recovered creation?");
  assert.equal(posts.length, 1);
  const saved = readFileSync(join(options.dataDir, "state.json"));
  assert.deepEqual(parseState(saved).auditLog?.filter(isKnownAuditEntry).map(({ action, reason, changes }) => [action, reason, changes[0].after]),
    [["tasteJudgeRecovered", "timeout", "Recovered creation?"], ["tasteJudgeDown", "timeout", "Deadline?"]]);
  assert.equal([saved.toString(), ...logs, ...loggedErrors].join(" ").includes(tasteKey), false);
});

test("missing Liquid key warns once and refuses every create without fetching", async (context) => {
  const request = context.mock.fn<typeof fetch>();
  const { create, updates, logs } = fixture(context, undefined, undefined, { apiKey: undefined, fetch: request });
  assert.equal(await create(), undefined);
  assert.equal(await create(), undefined);
  assert.deepEqual(updates.map(({ view }) => viewText(view)), [paused, paused]);
  assert.deepEqual(logs, ["LIQUID_API_KEY is missing. Market creation is paused."]);
  assert.equal(request.mock.callCount(), 0);
});
test("choice labels are included in the state sent to the judge", async (context) => {
  const request = context.mock.fn<typeof fetch>(async () => decision("offensive")); const { handlers, submission, updates } = fixture(context, undefined, undefined, { apiKey: tasteKey, fetch: request });
  const choices = " Fine \n Explicit betting \n Another ";
  const submit = (value: string) => handlers.submitCreate(submission("UCREATOR", location.channel, { ...creationFields("A harmless question?"), marketKind: selection("choice"), choices: field({ value }), excluded: field({ selected_users: ["UPLAYER"] }) }));
  await submit(choices); await submit("Alpha; Beta\nGamma"); await submit("Alpha\nBeta; Gamma");
  const state = (index: number) => JSON.parse(String(request.mock.calls[index].arguments[1]?.body)).state; assert.match(state(0), /Choices: \["Fine","Explicit betting","Another"\]/); assert.notEqual(state(1), state(2));
  assert.partialDeepStrictEqual(updates[0]?.view, { callback_id: "market_create", private_metadata: location.channel, blocks: [
    { type: "section", text: { text: "Markets can't include sexual, hateful, discriminatory or graphic content. Try rewording it." } },
    { block_id: "question", element: { initial_value: "A harmless question?" } }, { block_id: "criteria", element: { initial_value: "Release published" } },
    { block_id: "close", element: { initial_date_time: now / 1000 + 3600 }, hint: { text: "Close betting when the event happens, not after." } },
    { block_id: "marketKind", element: { initial_option: { value: "choice" } } },
    { block_id: "choices", element: { initial_value: choices } }, { block_id: "excluded", element: { initial_users: ["UPLAYER"] } },
  ] });
});
test("minimal choice verdicts allow creation without model, usage or numeric probabilities", async (context) => {
  const request = context.mock.fn<typeof fetch>(async () => Response.json({ answers: { verdict: { type: "choice", choice: "ok", probabilities: { ok: "unused" } } } })); const { create, posts } = fixture(context, undefined, undefined, { apiKey: tasteKey, fetch: request }); await create(); assert.equal(posts.length, 1);
});
test("taste verdicts log both allowed and refused decisions", async (context) => {
  const choices = ["ok", "offensive"];
  const { create, advance, options, engine, handlers } = fixture(context, undefined, undefined, { apiKey: tasteKey,
    fetch: async () => { advance(125); return decision(choices.shift()); } });
  const parent = await create();
  const refusal = await handlers.siteCreate("UCREATOR", randomUUID(), "fixture-digest", {
    kind: "create", question: "Will the release be announced?", criteria: "Release published",
    closeAt: now + 3_600_000, decideAt: now + 7_200_000, condition: { marketId: parent.id, outcome: "YES" },
  });
  assert.match(String(refusal), /graphic content/);
  const { probabilities, confidence } = (await decision().json()).answers.verdict;
  assert.deepEqual(readFileSync(join(options.dataDir, "taste-verdicts.jsonl"), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line)), ["ok", "offensive"].map((verdict) => ({
    at: new Date(now).toISOString(), creatorId: "UCREATOR", question: verdict === "ok" ? "Will it ship?" : "Will the release be announced?",
    resolution: "Release published", choices: [], verdict, probabilities, confidence, latencyMs: 125,
    ...(verdict === "offensive" && { condition: { question: parent.question, outcome: "YES" } }),
  })));
});
for (const [scenario, name] of [
  ["slow", "combined membership and judge budget leaves the second read within two seconds and acknowledges before audit"],
  ["new", "a new modal cannot create while the same creator is Checking"],
  ["retry", "a retry during Checking leaves the verdict to the original submission"],
]) test(name, { timeout: 10_000 }, async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const started = Promise.withResolvers<void>();
  const request = context.mock.fn<typeof fetch>(async () => decision(scenario === "retry" ? "offensive" : "ok"));
  request.mock.mockImplementationOnce(async () => new Promise((resolve) => { setTimeout(() => resolve(decision()), 4_000); started.resolve(); }));
  const { handlers, submission, engine, advance, errors, updates } = fixture(context, undefined, undefined, { apiKey: tasteKey, fetch: request });
  const input = submission("UCREATOR", location.channel, creationFields("Slow approval?"));
  const pending = handlers.submitCreate(input);
  await started.promise;
  assert.partialDeepStrictEqual(errors, [{ response_action: "update", view: { blocks: [{ text: { text: "Checking..." } }] } }]);
  if (scenario !== "slow") await handlers.submitCreate(scenario === "retry" ? input : submission("UCREATOR", location.channel, creationFields("Another market?")));
  advance(4_000); context.mock.timers.tick(4_000);
  await pending;
  assert.equal(engine.act("UCREATOR", { kind: "markets" }).length, 1);
  assert.equal(request.mock.callCount(), 1);
  assert.deepEqual(updates.map(({ view, ...target }) => [target, viewText(view)]), [[{ view_id: input.view.id }, "Market posted."]]);
  const expectedAck = scenario === "new" ? { response_action: "errors", errors: { question: "Still checking your last market." } } : errors[0];
  if (scenario !== "slow") assert.deepEqual(errors[1], expectedAck);
});
test("admin audit entries survive when taste events exceed the log limit", () => {
  const state = emptyState(); for (let entryIndex = 0; entryIndex < 998; entryIndex++) appendAudit(state, { adminId: "UADMIN", action: "adjustBalance", subject: `player-${entryIndex}`, reason: "Correction", source: "site", at: new Date(0).toISOString() }, { balance: 1 }, { balance: 2 });
  const auditTaste = (question: string) => appendAudit(state, { adminId: "UTASTEJUDGE", action: "tasteRefusal", subject: "tasteJudge", reason: "offensive", source: "slack", at: new Date(0).toISOString() }, { question: null }, { question }); auditTaste("oldest taste event"); auditTaste("newest taste event");
  for (const subject of ["new-admin-1", "new-admin-2"]) appendAudit(state, { adminId: "UADMIN", action: "adjustBalance", subject, reason: "Correction", source: "site", at: new Date(0).toISOString() }, { balance: 1 }, { balance: 2 });
  assert.equal(state.auditLog?.length, 1_000); assert.equal(state.auditLog?.filter(({ adminId }) => adminId === "UTASTEJUDGE").length, 0);
  assert.equal(state.auditLog?.filter(({ adminId }) => adminId === "UADMIN").length, 1_000);
});

test("run-once reports helper failures to its caller", (context) => {
  const { options } = fixture(context);
  const preload = `import { webApi } from ${JSON.stringify(import.meta.resolve("@slack/bolt"))};
    webApi.WebClient.prototype.apiCall = async () => ({
      ok: true, user_id: "UBOT", ts: "1", channels: [{ id: "CPUBLIC", is_channel: true }],
      messages: [{ type: "message", text: "snow", user: "UALICE", ts: String(Date.now() / 1000 - 1) }],
    });
    globalThis.fetch = async () => Response.json(JSON.parse(process.env.HELPER_BODY), { status: Number(process.env.HELPER_STATUS) });`;
  for (const [mode, status, body, exit] of [
    ["on", "502", { error: "unavailable" }, 1], ["on", "429", { limited: true }, 1],
    ["on", "200", { text: '{"skip":true,"reason":"quiet"}' }, 0], ["dry", "429", { limited: true }, 0],
  ] as const) {
    const env = { ...startupEnv(mkdtempSync(join(options.dataDir, "once-"))), DAILY_MARKET: mode,
      MODEL_HELPER_TOKEN: "test", HELPER_STATUS: status, HELPER_BODY: JSON.stringify(body) };
    const result = spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(preload)}`, new URL("../src/daily-market/run-once.ts", import.meta.url).pathname],
      { env, encoding: "utf8" });
    assert.equal(result.status, exit, result.stdout + result.stderr);
  }
});

for (const [actorId, allowed] of [
  ["UCREATOR", ["close", "exclude", "resolve"]],
  ["UOTHER", ["close", "exclude", "resolve", "void"]],
  ["UADMIN", ["close", "exclude", "resolve", "void", "editMarket", "reopenMarket", "deleteMarket"]],
  ["UPLAYER", []],
] as const) test(`signed site management respects the permissions of ${actorId}`, async context => {
  const { engine, handlers, posts, command, replies } = fixture(context,
    async () => ({ ok: true, members: [...channelMembers, "UADMIN"] }), undefined, { apiKey: undefined, buyFeeBasisPoints: 200 });
  await handlers.verifyMembership();
  engine.act("UADMIN", { kind: "setModerator", userId: "UOTHER", enabled: true, reason: "On call", source: "site" }, "grant");
  const secret = "test".repeat(8);
  let actionTime = now;
  const listener = await startActionListener({ secret, port: 0, host: "127.0.0.1" }, {
    now: () => actionTime, startedAt: now - 5000, checkMember: handlers.checkMember,
    readBalance: engine.readBalance, trade: handlers.siteTrade, manage: handlers.siteManage,
  });
  context.after(() => listener[Symbol.asyncDispose]());
  const address = listener.address();
  assert.ok(address && typeof address !== "string");
  const send = signedAction({ secret, url: new URL(`http://127.0.0.1:${address.port}/action`) }, () => actionTime);
  const preference = (enabled: boolean, userId = "UPLAYER") => send({ kind: "setResultDms", enabled, actorId: userId, requestId: randomUUID() }, context.signal);
  assert.equal((await preference(true)).status, 200);
  if (actorId === "UADMIN") {
    engine.act("UOUTSIDE", { kind: "setResultDms", enabled: true });
    await command("notify off", "UOUTSIDE");
    const slackOff = engine.readBalance("UOUTSIDE").player?.notifications?.resultDms;
    engine.act("UOUTSIDE", { kind: "setResultDms", enabled: true });
    const siteOff = await preference(false, "UOUTSIDE");
    assert.deepEqual([replies.at(-1)?.text, slackOff, siteOff.status, engine.readBalance("UOUTSIDE").player?.notifications?.resultDms],
      ["Result DMs off.", false, 200, false]);
    assert.equal((await preference(true, "UOUTSIDE")).status, 403);
    await command("notify on", "UOUTSIDE");
    assert.match(replies.at(-1)?.text ?? "", /Join/);
  }
  for (const scenario of [
    { kind: "close", payload: { reason: "Closing early" }, refusal: "Only the creator, an admin, or a moderator can close this market." },
    { kind: "exclude", payload: { excludedIds: ["UPLAYER"] }, refusal: "Only the creator, an admin, or a moderator can change who can't bet." },
    { kind: "resolve", payload: { winner: "YES" }, refusal: "Only the creator, an admin, or a moderator can resolve this market." },
    { kind: "void", payload: {}, refusal: "Only an admin or moderator can void a market" },
    { kind: "editMarket", payload: { reason: "Correction", question: "Corrected question?", criteria: "New criteria",
      closeAt: now + 90_000, decideAt: now + 180_000, excludedIds: ["UPLAYER"] }, refusal: "Admin access required" },
    { kind: "reopenMarket", payload: { reason: "Correction" }, refusal: "Admin access required" },
    { kind: "deleteMarket", payload: { reason: "Test market" }, refusal: "Admin access required" },
  ] as const) {
    actionTime += 1000;
    const creator = scenario.kind === "reopenMarket" || scenario.kind === "deleteMarket" ? "UADMIN" : "UCREATOR";
    const { id: marketId } = engine.act(creator, {
      kind: "create", question: `Will ${scenario.kind} work?`, criteria: "Official record", closeAt: now + 60_000, decideAt: now + 120_000,
    });
    engine.act("UBOT", { kind: "post", marketId, ...location });
    if (["resolve", "void", "reopenMarket"].includes(scenario.kind)) {
      const shares = fillTrade(engine, "UPLAYER", marketId, "YES");
      if (scenario.kind === "void" && actorId === "UOTHER") fillTrade(engine, "UPLAYER", marketId, "YES", "sell", shares);
    }
    if (scenario.kind === "resolve") engine.act("UCREATOR", { kind: "close", marketId });
    if (scenario.kind === "reopenMarket") {
      engine.act("UOTHER", { kind: "setResultDms", enabled: true });
      fillTrade(engine, "UOTHER", marketId, "NO");
      engine.act(creator, { kind: "close", marketId });
      await handlers.siteManage(creator, randomUUID(), "setup", { kind: "resolve", marketId, winner: "YES" });
    }
    const expectedSettlement = scenario.kind === "reopenMarket" ? engine.readMarket(marketId).settlement : undefined;
    const count = posts.length;
    const before = engine.readBalance("UPLAYER").player?.balance ?? 0;
    const payload = { kind: scenario.kind, ...scenario.payload, expectedSettlement, marketId, actorId, requestId: randomUUID() };
    const response = await send(payload, context.signal);
    if (!(allowed as readonly string[]).includes(scenario.kind)) {
      assert.equal(response.status, 422);
      assert.equal((await response.json()).text, scenario.refusal);
      assert.equal(posts.length, count);
      continue;
    }
    assert.equal(response.status, 200);
    const balance = engine.readBalance("UPLAYER").player?.balance ?? 0;
    const settlementDms = posts.slice(count).filter(post => post.channel.startsWith("D")).map(({ channel, text }) => [channel, text]);
    if (scenario.kind === "resolve") assert.deepEqual(settlementDms, [["DPLAYER", `Will resolve work? resolved YES. You won ${balance - before} credits.`]]);
    if (scenario.kind === "void") assert.deepEqual(settlementDms, [["DPLAYER", `Will void work? was voided. Your ${balance - before} credits are refunded.`]]);
    if (scenario.kind === "resolve" || scenario.kind === "void") assert.ok(balance > before);
    if (scenario.kind === "editMarket") {
      const market = engine.readMarket(marketId);
      assert.equal(market.question, scenario.payload.question);
      assert.equal(market.criteria, scenario.payload.criteria);
      assert.equal(Date.parse(market.closeAt), scenario.payload.closeAt);
      assert.equal(Date.parse(market.decideAt ?? ""), scenario.payload.decideAt);
      assert.deepEqual(market.excludedIds, ["UPLAYER"]);
    }
    if (scenario.kind === "reopenMarket") {
      assert.deepEqual(settlementDms, [["DPLAYER", `Will reopenMarket work? payouts were reversed. ${before - balance} credits were taken back.`],
        ["DOTHER", "Will reopenMarket work? payouts were reversed."]]);
      assert.ok(balance < before);
      assert.equal(engine.readMarket(marketId).settlement, null);
    }
    const after = posts.length;
    const replay = await send(payload, context.signal);
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), await response.json());
    assert.equal(engine.readBalance("UPLAYER").player?.balance ?? 0, balance);
    assert.equal(posts.length, after);
    assert.equal((await send({ ...payload, marketId: randomUUID() }, context.signal)).status, 409);
  }
});

test("signed event management accepts moderator actions and replays the original event ID", async context => {
  const { engine, handlers, posts, options } = fixture(context, undefined, undefined, undefined, undefined, ["UOTHER"]);
  await handlers.verifyMembership();
  const secret = "test".repeat(8);
  const listener = await startActionListener({ secret, port: 0, host: "127.0.0.1" }, {
    now: () => now, startedAt: now - 5000, checkMember: handlers.checkMember, readBalance: engine.readBalance,
    trade: handlers.siteTrade, manage: handlers.siteManage, create: handlers.siteCreate,
  });
  context.after(() => listener[Symbol.asyncDispose]());
  const address = listener.address();
  assert(address && typeof address === "object");
  const send = signedAction({ secret, url: new URL(`http://127.0.0.1:${address.port}/action`) }, () => now);
  const post = (payload: object) => send({ actorId: "UOTHER", requestId: randomUUID(), ...payload }, context.signal);
  const fields = { eventKind: "league", name: "Season", description: "🎉".repeat(280), startsAt: now, endsAt: now + 5000, scoreDays: 14 };
  const create = { kind: "createEvent", ...fields, requestId: randomUUID() };
  const first = await post(create);
  assert.equal(first.status, 200);
  const created = await first.json();
  assert.equal(created.kind, "eventCreated");
  assert.deepEqual(await (await post(create)).json(), created);
  assert.equal((await post({ ...create, name: "New name" })).status, 409);
  const postCount = posts.length;
  const update = { ...fields, kind: "updateEvent", eventId: created.eventId };
  assert.equal((await post({ ...update, description: "", scoreDays: 29 })).status, 400);
  assert.equal((await post({ ...update, scoreDays: 28 })).status, 200);
  assert.equal((await post({ ...update, scoreDays: undefined, name: "New name" })).status, 200);
  const saved = JSON.parse(readFileSync(join(options.dataDir, "state.json"), "utf8"));
  assert.equal(saved.events[created.eventId].scoreDays, 28);
  assert.deepEqual(saved.auditLog[1].changes, [{ field: ["scoreDays"], before: 14, after: 28 }]);
  assert.equal(posts.length, postCount);
});

test("site moderation audit entries round-trip through the saved snapshot", async context => {
  const { engine, handlers, options } = fixture(context);
  const audit = { reason: "On call", source: "site" } as const;
  await handlers.verifyMembership();
  engine.act("UADMIN", { ...audit, kind: "setModerator", userId: "UOTHER", enabled: true }, "grant");
  const create = () => engine.act("UCREATOR", {
    kind: "create", question: "Will it rain?", criteria: "Official record", closeAt: now + 60_000, decideAt: now + 120_000,
  }).id;
  const resolved = create();
  engine.act("UCREATOR", { kind: "close", marketId: resolved });
  const actions: [string, SiteManage][] = [
    ["UOTHER", { kind: "void", marketId: create() }],
    ["UOTHER", { kind: "resolve", marketId: resolved, winner: "YES" }],
    ["UADMIN", { kind: "exclude", marketId: create(), excludedIds: ["UPLAYER"] }],
  ];
  for (const [actorId, action] of actions) {
    const result = await handlers.siteManage(actorId, randomUUID(), requestDigest(actorId, action), action);
    assert.ok(typeof result === "object" && "kind" in result && result.kind === "updated");
  }
  const state = parseState(readFileSync(join(options.dataDir, "state.json")));
  assert.deepEqual(state.auditLog?.slice(0, 3).map(({ action, adminId, source }) => [action, adminId, source]), [
    ["exclude", "UADMIN", "site"], ["resolve", "UOTHER", "site"], ["void", "UOTHER", "site"],
  ]);
});

test("promo changes require an admin and audit each successful command", async (context) => {
  const { command, engine, options, replies } = fixture(context);
  const slide = { kicker: "News", headline: "*<Update>*", line: "https://example.com" };
  const add = "promo add News | *<Update>* | https://example.com";
  const read = () => parseState(readFileSync(join(options.dataDir, "state.json")));
  for (const input of [add, "promo list", "promo remove 1"]) {
    await command(input, "UENV");
    assert.match(replies.at(-1)?.text ?? "", /Only an admin/);
  }
  assert.throws(() => engine.act("UENV", { kind: "setPromos", promos: [slide] }), /Only an admin/);
  await command(add, "UADMIN");
  assert.deepEqual(read().promos, [slide]);
  await command("promo list", "UADMIN");
  assert.deepEqual(replies.at(-1), { response_type: "ephemeral", text: "1. News | *<Update>* | https://example.com", mrkdwn: false, blocks: [
    { type: "section", text: { type: "plain_text", emoji: false, text: "1. News | *<Update>* | https://example.com" } },
  ] });
  for (const invalid of ["promo remove 2", "promo add News | | Empty", "promo add News | Headline | Multi\nline"]) {
    await command(invalid, "UADMIN");
    assert.match(replies.at(-1)?.text ?? "", /Usage/);
    assert.deepEqual(read().promos, [slide]);
  }
  await command("promo remove 1", "UADMIN");
  assert.equal(read().promos, undefined);
  assert.deepEqual(read().auditLog?.map(({ action, source }) => [action, source]),
    [["setPromos", "slack"], ["setPromos", "slack"]]);
});

for (const scenario of ["confirmation", "engine refusal", "replay", "another player"]) {
  test(`site bankruptcy: ${scenario}`, async context => {
    const { engine, handlers, posts, options } = fixture(context);
    await handlers.verifyMembership();
    const secret = "test".repeat(8);
    const listener = await startActionListener({ secret, port: 0, host: "127.0.0.1" }, {
      now: () => now, startedAt: now - 5000, checkMember: handlers.checkMember,
      readBalance: engine.readBalance, trade: handlers.siteTrade, bankrupt: handlers.siteBankrupt,
    });
    context.after(() => listener[Symbol.asyncDispose]());
    const address = listener.address();
    assert.ok(address && typeof address !== "string");
    const snapshot = () => parseState(readFileSync(join(options.dataDir, "state.json")));
    const { createBankruptcyRoute, BANKRUPTCY_COOKIE, parseCookies } = await import("@monyo-markets/site-server");
    const origin = "https://markets.example";
    const route = createBankruptcyRoute({ origin, secret, action: { secret, url: new URL(`http://127.0.0.1:${address.port}/action`) } },
      () => ({ value: snapshot(), fallback: false }), () => now);
    const viewer = { userId: "UPLAYER", session: "player-session" };
    const send = (fields: Record<string, string>, who = viewer) => route.submit({
      method: "POST", origin, fetchSite: "same-origin",
      body: new Request(origin, { method: "POST", body: new URLSearchParams({ csrf: route.csrf(who.session), ...fields }) }),
    }, who);
    const panel = (response: Awaited<ReturnType<typeof send>>) =>
      route.panel(viewer, parseCookies(response.headers["Set-Cookie"] as string).get(BANKRUPTCY_COOKIE));
    assert.equal((await send({ confirmation: "forged" })).status, 403);
    const pending = panel(await send({}));
    assert.ok(pending && "proof" in pending);
    assert.equal(posts.length, 0);
    assert.equal(snapshot().players.UPLAYER, undefined);
    const fields = { confirmation: pending.proof };
    if (scenario === "another player") {
      assert.equal((await send({ ...fields, actorId: "UOTHER" })).status, 400);
      assert.equal((await send(fields, { userId: "UOTHER", session: "other-session" })).status, 403);
      assert.deepEqual(snapshot().players, {});
      return;
    }
    if (scenario === "engine refusal") {
      engine.act("UPLAYER", { kind: "bankrupt" });
      assert.deepEqual(panel(await send(fields)), { notice: "Bankruptcy already used this month" });
      assert.equal(posts.length, 0);
      return;
    }
    assert.deepEqual(panel(await send(fields)), { notice: "Balance reset to 500 credits." });
    if (scenario === "replay") assert.deepEqual(panel(await send(fields)), { notice: "Balance reset to 500 credits." });
    assert.equal(snapshot().players.UPLAYER.bankruptcyCount, 1);
    assert.equal(snapshot().players.UPLAYER.balance, 500);
    assert.deepEqual(posts, [
      { channel: location.channel, text: "<@UPLAYER> reset their balance. Bankruptcy count: 1." },
      { channel: "DADMIN", text: "<@UPLAYER> went bankrupt (1,000 credits left). No trade partners this week." },
    ]);
  });
}

test("Slack edits tracked market titles and retries a failed refresh once", async context => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const hold = Promise.withResolvers<void>();
  const title = "title-the-oracle";
  const { engine, handlers, posts, command, replies, failures } = fixture(context, undefined, undefined, undefined, undefined, [],
    post => post.text?.startsWith("Fog?") ? hold.promise : undefined, undefined, undefined, undefined,
    { UCREATOR: { balance: 500, allowancePeriodStart: now, bankruptcyCount: 0, bankruptcyMonth: null,
      owned: [title], equipped: { title } } });
  const flag = (value: "everyone" | "staff" | "off") => handlers.siteManage("UADMIN", randomUUID(), "digest",
    { kind: "setFeatureFlag", flag: "cosmetics", value, reason: "Test visibility" });
  const equip = (itemId: string | null) => handlers.siteShop("UCREATOR", randomUUID(), "digest", { kind: "equip", slot: "title", itemId });
  const create = (actorId: string, question: string, excludedIds: string[] = []) => engine.act(actorId,
    { kind: "create", question, criteria: "Official record", closeAt: now + 60_000, decideAt: now + 120_000, excludedIds }).id;
  await flag("everyone");
  const snow = create("UPLAYER", "Snow?", ["UCREATOR"]);
  const fog = create("UCREATOR", "Fog?");
  const hail = create("UOTHER", "Hail?");
  create("UCREATOR", "Rain?");
  await handlers.syncPost("UPLAYER", snow);
  await handlers.syncPost("UOTHER", hail);
  await command("leaderboard", "UCREATOR");
  const publishing = handlers.syncPost("UCREATOR", fog);
  failures.nextUpdate = true;
  await flag("staff");
  hold.resolve();
  await publishing;
  await new Promise(setImmediate);
  assert.deepEqual([failures.nextUpdate, posts.length], [false, 4]);
  context.mock.timers.runAll();
  await new Promise(setImmediate);
  const titled = /<@UCREATOR> \(The Oracle\)/;
  const edit = (post: typeof posts[number]) => [post.text?.split("\n")[0], "ts" in post && post.ts, titled.test(post.text ?? "")];
  assert.doesNotMatch(replies.at(-1)?.text ?? "", titled);
  assert.deepEqual(posts.slice(0, 4).map(edit), [["Snow?", false, false], ["Snow?", location.ts, true], ["Hail?", false, false], ["Fog?", false, false]]);
  assert.match(JSON.stringify(posts[1].blocks), titled);
  assert.deepEqual(posts.slice(4).map(edit), ["Snow?", "Fog?", "Hail?"].map(question => [question, location.ts, false]));
  await flag("off");
  assert.equal(posts.length, 7);
  await flag("everyone");
  await new Promise(setImmediate);
  assert.deepEqual(posts.slice(7).map(edit), [["Snow?", location.ts, true], ["Fog?", location.ts, true], ["Hail?", location.ts, false]]);
  equip(title);
  await new Promise(setImmediate);
  assert.equal(posts.length, 10);
  equip(null);
  await new Promise(setImmediate);
  assert.deepEqual(posts.slice(10).map(edit), ["Snow?", "Fog?"].map(question => [question, location.ts, false]));
});

test("signed shop forms return prices and replay one durable purchase", async context => {
  const item = { id: "blue-name", kind: "nameColor", color: "blue", label: "Blue name", price: 75 } as const;
  const { engine, handlers, options } = fixture(context, undefined, undefined, undefined, undefined, [], undefined, [item]);
  const setCosmetics = (value: "everyone" | "off") => engine.act("UADMIN",
    { kind: "setFeatureFlag", flag: "cosmetics", value, reason: "Test shop visibility", source: "site" }, randomUUID());
  setCosmetics("everyone");
  await handlers.verifyMembership();
  const secret = "test".repeat(8);
  const listener = await startActionListener({ secret, port: 0, host: "127.0.0.1" }, {
    now: () => now, startedAt: now - 5000, checkMember: handlers.checkMember,
    readBalance: engine.readBalance, trade: handlers.siteTrade, shop: handlers.siteShop,
  });
  context.after(() => listener[Symbol.asyncDispose]());
  const address = listener.address();
  assert.ok(address && typeof address !== "string");
  const action = { secret, url: new URL(`http://127.0.0.1:${address.port}/action`) };
  const { createShopRoute, signedAction } = await import("@monyo-markets/site-server");
  const origin = "https://markets.example";
  const read = () => parseState(readFileSync(join(options.dataDir, "state.json")));
  const cached = read();
  const route = createShopRoute({ origin, secret, action }, (force?: boolean) =>
    ({ value: force ? read() : cached, fallback: false }), () => now);
  const viewer = { userId: "UPLAYER", session: "player-session" };
  const requestId = randomUUID();
  const purchase = { kind: "shopBuy", itemId: item.id, expectedPrice: "75", requestId };
  const send = (fields: Record<string, string>) => route.submit({
    method: "POST", origin, fetchSite: "same-origin",
    body: new Request(origin, { method: "POST", body: new URLSearchParams({ csrf: route.csrf(viewer.session), ...fields }) }),
  }, viewer);
  const mismatch = await send({ ...purchase, expectedPrice: "70" });
  assert.equal(mismatch.status, 422);
  assert.equal(JSON.parse(mismatch.body).price, 75);
  assert.match((await send({ ...purchase, itemId: "retired-title" })).body, /Unknown shop item/);
  const first = await send(purchase);
  assert.equal(first.status, 200);
  assert.deepEqual(JSON.parse(first.body), { kind: "purchased", itemId: item.id, price: 75, balance: 925 });
  assert.deepEqual(await send(purchase), first);
  assert.equal((await send({ ...purchase, expectedPrice: "70" })).status, 409);
  assert.match((await send({ ...purchase, requestId: randomUUID() })).body, /already own/);
  assert.equal((await send({ kind: "equip", slot: "nameColor", itemId: item.id, requestId: randomUUID() })).status, 200);
  const post = signedAction(action, () => now);
  for (const payload of [{ ...purchase, requestId: randomUUID() }, { kind: "equip", slot: "avatar", itemId: item.id, requestId: randomUUID() }]) {
    assert.equal((await post({ actorId: viewer.userId, ...payload }, AbortSignal.timeout(2000))).status, 400);
  }
  const state = read();
  assert.deepEqual(state.economy?.filter(entry => entry.kind === "shop"),
    [{ kind: "shop", itemId: item.id, userId: viewer.userId, amount: -75, at: new Date(now).toISOString() }]);
  setCosmetics("off");
  const blocked = await send(purchase);
  assert.deepEqual([blocked.status, blocked.body], [403, "Shop unavailable."]);
  engine[Symbol.dispose]();
  const reopened = openEngine(options);
  context.after(() => reopened[Symbol.dispose]());
  assert.equal(reopened.readBalance(viewer.userId).player?.balance, 925);
  assert.deepEqual(reopened.readBalance(viewer.userId).player?.owned, [item.id]);
  const buy = { kind: "shopBuy", itemId: item.id, expectedPrice: 75 } as const;
  assert.equal(reopened.act(viewer.userId, buy, `site:shopBuy:${requestId}`, requestDigest(viewer.userId, buy)).balance, 925);
});

test("website admin grants use current channel membership after the Slack cache expires", async context => {
  const { engine, handlers, advance } = fixture(context, async () => ({ ok: true, members: ["UADMIN", "UOTHER"] }));
  await handlers.verifyMembership();
  assert.equal(handlers.isActiveMember("UOTHER"), true);
  advance(60_001);
  assert.equal(await handlers.checkMember("UADMIN"), "member");
  assert.equal(handlers.isActiveMember("UOTHER"), false);

  for (const [userId, expected] of [["UABSENT", "Admin must be a channel member"], ["UOTHER", "updated"]]) {
    const action = { kind: "setAdmin", userId, enabled: true, reason: "Market coverage" } as const;
    const result = await handlers.siteManage("UADMIN", randomUUID(), requestDigest("UADMIN", action), action);
    assert.equal(typeof result === "string" ? result : "kind" in result ? result.kind : "conflict", expected);
  }
  assert.deepEqual(engine.adminIds(), ["UADMIN", "UOTHER"]);
});
