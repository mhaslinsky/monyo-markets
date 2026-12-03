import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { App, webApi } from "@slack/bolt";
import type { types, ViewErrorsResponseAction, ViewStateValue } from "@slack/bolt";
import { openEngine } from "../src/engine.ts";
import { marketHandlers } from "../src/slack-market.ts";
import { creditsLine, marketList, marketPost } from "../src/slack-views.ts";
import { startSlack } from "../src/slack.ts";

const now = Date.parse("2026-12-03T15:00:00Z");
const location = { channel: "CMARKETS", ts: "1234.5678" };
const noop = async () => {};
const channelMembers = ["UCREATOR", "UPLAYER", "UOTHER"];

function fixture(context: TestContext, members: webApi.WebClient["conversations"]["members"] = async () => ({ ok: true, members: channelMembers })) {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-slack-"));
  let clock = now;
  const options = { dataDir, now: () => clock, adminIds: ["UADMIN"], bankruptcyThreshold: 1001 };
  const engine = openEngine(options);
  context.after(() => { engine[Symbol.dispose](); rmSync(dataDir, { recursive: true, force: true }); });
  const posts: { text?: string; blocks?: (types.Block | types.KnownBlock)[]; channel: string }[] = [];
  const replies: { text?: string; blocks?: (types.Block | types.KnownBlock)[]; response_type?: string }[] = [];
  const views: types.View[] = [];
  const errors: ViewErrorsResponseAction[] = [];
  const logs: string[] = [];
  const failures = { post: false };
  const handlers = marketHandlers({
    ...options, engine, marketChannel: location.channel, log: (message) => { logs.push(message); },
    client: {
      chat: {
        postMessage: async (post) => { if (failures.post) throw new Error("Slack unavailable"); posts.push(post); return { ok: true, ...location }; },
        update: async (post) => { posts.push(post); return { ok: true }; },
        postEphemeral: async (post) => { replies.push({ text: "text" in post ? post.text : undefined, blocks: "blocks" in post ? post.blocks : undefined }); return { ok: true }; },
      },
      views: { open: async ({ view }) => { views.push(view); return { ok: true }; } },
      conversations: { members, open: async () => ({ ok: true, channel: { id: "DADMIN" } }) },
    },
  });
  let nextId = 0;
  const interaction = (actorId: string) => ({ actorId, ...location, interactionId: String(++nextId), triggerId: "trigger-test", ack: noop });
  const respond = async (reply: typeof replies[number]) => { replies.push(reply); };
  const submission = (actorId: string, private_metadata: string, values: Record<string, ReturnType<typeof field>>) => ({
    ...interaction(actorId), view: { private_metadata, state: { values } },
    ack: async (response?: ViewErrorsResponseAction) => { if (response) errors.push(response); },
  });
  async function create(question = "Will it ship?", job = "not-about-a-job") {
    await handlers.submitCreate(submission("UCREATOR", location.channel, creationFields(question, job)));
    return engine.act("UCREATOR", { kind: "markets" })[0];
  }
  async function quote(actorId: string, marketId: string) {
    await handlers.submitTrade(submission(actorId, JSON.stringify({ marketId, trade: "buy", channel: location.channel }), {
      side: selection("YES"), amount: field({ value: "100" }),
    }));
    assert.match(replies.at(-1)?.text ?? "", /shares.*100 credits.*50%/);
    return confirmValue();
  }
  function confirmValue() {
    const block = replies.at(-1)?.blocks?.find((entry) => entry.type === "actions") as types.ActionsBlock;
    const button = block.elements[0] as types.Button;
    assert.equal(button.action_id, "market_confirm");
    assert.ok(button.value);
    return button.value;
  }
  const press = (actorId: string, actionId: string, value: string) =>
    handlers.press({ ...interaction(actorId), actionId, value, respond });
  const command = (text: string, actorId = "UPLAYER") => handlers.command({ ...interaction(actorId), text, respond });
  return { create, quote, confirmValue, press, command, posts, replies, views, errors, handlers, submission, engine, options, logs, failures, advance: (ms: number) => { clock += ms; } };
}

test("create opens a modal with the four market fields", async (context) => {
  const { command, views } = fixture(context);
  await command("create");
  assert.deepEqual(views[0].blocks.map((block) => block.block_id), ["question", "criteria", "close", "job"]);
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

test("confirming a fresh quote fills and the post shows the new price", async (context) => {
  const { create, quote, press, posts, replies, engine } = fixture(context);
  const market = await create();
  await press("UPLAYER", "market_confirm", await quote("UPLAYER", market.id));
  assert.match(replies.at(-1)?.text ?? "", /^Filled /);
  assert.equal(engine.act("UPLAYER", { kind: "balance" }).balance, 900);
  const yes = engine.act("UPLAYER", { kind: "market", marketId: market.id }).priceBasisPoints.YES / 100;
  assert.ok(posts.at(-1)?.text?.includes(`YES ${yes}%`));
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
  const { create, press, posts } = fixture(context);
  await press("UADMIN", "market_void", (await create()).id);
  assert.match(posts.at(-1)?.text ?? "", /Voided/);
  assert.deepEqual(posts.at(-1)?.blocks?.map((block) => block.type), ["section"]);
});

test("a user-written channel mention is escaped in the market post", async (context) => {
  const { create, posts } = fixture(context);
  await create("Ship & announce <!channel>?");
  assert.match(posts[0].text ?? "", /Ship &amp; announce &lt;!channel&gt;\?/);
});

test("someone else's job is refused on the job field", async (context) => {
  const { create, errors } = fixture(context);
  assert.equal(await create("Will they leave?", "about-someone-elses-job"), undefined);
  assert.deepEqual(errors[0], { response_action: "errors", errors: { job: "Market about someone else's job refused" } });
});

test("bankruptcy is announced in the market channel with the count", async (context) => {
  const { command, posts } = fixture(context);
  await command("bankrupt");
  assert.match(`${posts[0].channel} ${posts[0].text}`, /CMARKETS <@UPLAYER>.*Bankruptcy count: 1/);
});

test("missing admin IDs refuse startup by name", async () => {
  await assert.rejects(startSlack({ SLACK_BOT_TOKEN: "token", SLACK_APP_TOKEN: "app", MARKET_CHANNEL_ID: "channel" }), /ADMIN_USER_IDS/);
});

test("market post reference survives reopening the engine", async (context) => {
  const { create, engine, options } = fixture(context);
  const market = await create();
  engine[Symbol.dispose]();
  const reopened = openEngine(options);
  context.after(() => reopened[Symbol.dispose]());
  assert.deepEqual(reopened.act("UCREATOR", { kind: "market", marketId: market.id }).post, location);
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

test("bankruptcy reset succeeds when its announcement fails", async (context) => {
  const { command, replies, failures, logs } = fixture(context);
  failures.post = true;
  await command("bankrupt");
  assert.match(replies.at(-1)?.text ?? "", /^Balance reset to 500 credits/);
  assert.ok(logs.includes("Bankruptcy announcement failed"));
});

for (const [name, expected] of [
  ["Bolt initialization failure", /Slack initialization failed: invalid_auth/],
  ["Slack membership startup failure", /Slack channel membership initialization failed: missing_scope.*groups:read.*channels:read.*reinstall.*invite the bot/],
] as const) {
  test(`${name} stops startup by name before Socket Mode`, async (context) => {
    const { options } = fixture(context);
    context.mock.method(webApi.WebClient.prototype, "apiCall", async () => ({ ok: false, error: "missing_scope" }));
    context.mock.method(App.prototype, "init", async () => {
      if (name === "Bolt initialization failure") throw new Error("invalid_auth");
    });
    context.mock.method(App.prototype, "start", async () => { throw new Error("Socket Mode started"); });
    await assert.rejects(startSlack(startupEnv(mkdtempSync(join(options.dataDir, "startup-")))), expected);
  });
}

test("Bolt modal replay with a new trigger keeps one market", async (context) => {
  const { options } = fixture(context);
  context.mock.method(webApi.WebClient.prototype, "apiCall", async () => ({ ok: true, ...location, members: channelMembers }));
  const views = context.mock.method(App.prototype, "view");
  const dataDir = mkdtempSync(join(options.dataDir, "replay-"));
  context.mock.method(App.prototype, "start", async () => {
    const listener = views.mock.calls.find(({ arguments: [name] }) => String(name) === "market_create")?.arguments[1];
    assert.ok(listener);
    const view = { id: "VREPLAY", state: { values: creationFields("Replay?", "not-about-a-job") } };
    for (const trigger_id of ["trigger-original", "trigger-replay"]) {
      await Reflect.apply(listener, undefined, [{ body: { user: { id: "UCREATOR" }, trigger_id }, view, ack: noop }]);
    }
    throw new Error("Test socket stopped");
  });
  await assert.rejects(startSlack(startupEnv(dataDir), options.now), /Test socket stopped/);
  const reopened = openEngine({ ...options, dataDir });
  context.after(() => reopened[Symbol.dispose]());
  assert.equal(reopened.act("UCREATOR", { kind: "markets" }).length, 1);
});

for (const [name, actor, allowed, pages, failure, entry] of [
  ["non-member command is refused", "UOUTSIDE", false, 1, false],
  ["non-member confirm press is refused", "UOUTSIDE", false, 1, false, "press"],
  ["non-member create submission is refused", "UOUTSIDE", false, 1, false, "question"],
  ["non-member trade submission is refused", "UOUTSIDE", false, 1, false, "amount"],
  ["member command reaches the engine until cache expiry", "UPLAYER", true, 1, false],
  ["admin outside the channel skips lookup", "UADMIN", true, 0, false],
  ["failed membership read refuses", "UPLAYER", false, 1, true],
  ["membership includes the second page", "UPLAYER", true, 2, false],
] as const) {
  test(name, async (context) => {
    const lookup = context.mock.fn<webApi.WebClient["conversations"]["members"]>(async ({ cursor }) => {
      if (failure) return { ok: false, error: "missing_scope" };
      if (pages === 2 && !cursor) return { ok: true, members: [], response_metadata: { next_cursor: "next" } };
      return { ok: true, members: channelMembers };
    });
    const { command, press, handlers, submission, engine, replies, errors, logs, advance } = fixture(context, lookup);
    const act = context.mock.method(engine, "act");
    if (entry === "press") await press(actor, "market_confirm", "quote");
    else if (entry === "question") await handlers.submitCreate(submission(actor, location.channel, creationFields("Will it ship?", "not-about-a-job")));
    else if (entry === "amount") await handlers.submitTrade(submission(actor, JSON.stringify({ trade: "buy", marketId: "market", channel: location.channel }), {
      side: selection("YES"), amount: field({ value: "100" }),
    }));
    else await command("balance", actor);
    assert.equal(act.mock.callCount(), Number(allowed));
    assert.deepEqual(lookup.mock.calls.map(({ arguments: args }) => args[0]), [
      ...(pages ? [{ channel: location.channel, cursor: undefined, limit: 1000 }] : []),
      ...(pages === 2 ? [{ channel: location.channel, cursor: "next", limit: 1000 }] : []),
    ]);
    const refusal = failure ? "Couldn't check channel membership. Try again." : "Join <#CMARKETS> to play.";
    if (entry === "question" || entry === "amount")
      assert.deepEqual(errors[0], { response_action: "errors", errors: { [entry]: refusal } });
    else assert.deepEqual(replies[0], { ...(entry === "press" ? { replace_original: false } : {}),
      response_type: "ephemeral", text: allowed ? `Balance: 1000 credits · Bankruptcies: 0\n${creditsLine}` : refusal });
    if (failure || (allowed && pages === 1)) {
      advance(failure ? 0 : 59_999);
      await command("balance", actor);
      assert.equal(lookup.mock.callCount(), failure ? 2 : 1);
      if (failure) assert.equal(logs.length, 2);
      else {
        lookup.mock.mockImplementation(async () => ({ ok: true, members: [] }));
        advance(1);
        await command("balance", actor);
        assert.equal(replies.at(-1)?.text, "Join <#CMARKETS> to play.");
      }
    }
  });
}

function startupEnv(dataDir: string) {
  return { SLACK_BOT_TOKEN: "xoxb-test", SLACK_APP_TOKEN: "xapp-test", MARKET_CHANNEL_ID: location.channel,
    ADMIN_USER_IDS: "UADMIN", DATA_DIR: dataDir };
}

const field = (value: Partial<ViewStateValue>) => ({ value: { type: "test", ...value } });
const selection = (value: string) => field({ selected_option: { text: { type: "plain_text", text: value }, value } });
const creationFields = (question: string, job: string) => ({
  question: field({ value: question }), criteria: field({ value: "Release published" }),
  close: field({ selected_date_time: now / 1000 + 3600 }), job: selection(job),
});
