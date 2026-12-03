import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import type { types, ViewErrorsResponseAction, ViewStateValue } from "@slack/bolt";
import { openEngine } from "../src/engine.ts";
import { marketHandlers } from "../src/slack-market.ts";
import { startSlack } from "../src/slack.ts";

const now = Date.parse("2026-12-03T15:00:00Z");
const location = { channel: "CMARKETS", ts: "1234.5678" };
const noop = async () => {};

function fixture(context: TestContext) {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-slack-"));
  const options = { dataDir, now: () => now, adminIds: ["UADMIN"], bankruptcyThreshold: 1001 };
  const engine = openEngine(options);
  context.after(() => { engine[Symbol.dispose](); rmSync(dataDir, { recursive: true, force: true }); });
  const posts: { text?: string; blocks?: (types.Block | types.KnownBlock)[]; channel: string }[] = [];
  const replies: { text?: string; blocks?: (types.Block | types.KnownBlock)[]; response_type?: string }[] = [];
  const views: types.View[] = [];
  const errors: (ViewErrorsResponseAction | undefined)[] = [];
  const handlers = marketHandlers({
    ...options, engine, marketChannel: location.channel, log: (message, error) => assert.fail(`${message}: ${error}`),
    client: {
      chat: {
        postMessage: async (post) => { posts.push(post); return { ok: true, ...location }; },
        update: async (post) => { posts.push(post); return { ok: true }; },
        postEphemeral: async (post) => { replies.push({ text: "text" in post ? post.text : undefined, blocks: "blocks" in post ? post.blocks : undefined }); return { ok: true }; },
      },
      views: { open: async ({ view }) => { views.push(view); return { ok: true }; } },
      conversations: { open: async () => ({ ok: true, channel: { id: "DADMIN" } }) },
    },
  });
  let nextId = 0;
  const interaction = (actorId: string) => ({ actorId, ...location, interactionId: String(++nextId), ack: noop });
  const respond = async (reply: typeof replies[number]) => { replies.push(reply); };
  const field = (value: Partial<ViewStateValue>) => ({ value: { type: "test", ...value } });
  const submission = (actorId: string, private_metadata: string, values: Record<string, ReturnType<typeof field>>) => ({
    ...interaction(actorId), view: { private_metadata, state: { values } },
    ack: async (response?: ViewErrorsResponseAction) => { errors.push(response); },
  });
  async function create(question = "Will it ship?", job = "not-about-a-job") {
    await handlers.submitCreate(submission("UCREATOR", location.channel, {
      question: field({ value: question }), criteria: field({ value: "Release published" }),
      close: field({ selected_date_time: now / 1000 + 3600 }),
      job: field({ selected_option: { text: { type: "plain_text", text: "Job" }, value: job } }),
    }));
    return engine.act("UCREATOR", { kind: "markets" })[0];
  }
  async function quote(actorId: string, marketId: string) {
    await handlers.submitTrade(submission(actorId, JSON.stringify({ marketId, trade: "buy", channel: location.channel }), {
      side: field({ selected_option: { text: { type: "plain_text", text: "YES" }, value: "YES" } }), amount: field({ value: "100" }),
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
  const command = (text: string) => handlers.command({ ...interaction("UPLAYER"), text, respond });
  return { create, quote, confirmValue, press, command, posts, replies, views, errors, engine, options };
}

test("create opens a modal with the four market fields", async (context) => {
  const { command, views } = fixture(context);
  await command("create");
  assert.deepEqual(views[0].blocks.map((block) => block.block_id), ["question", "criteria", "close", "job"]);
});

test("personal views are ephemeral and carry the credits line", async (context) => {
  const { command, replies } = fixture(context);
  for (const subcommand of ["balance", "positions", "leaderboard"]) await command(subcommand);
  assert.equal(replies.length, 3);
  for (const reply of replies) {
    assert.equal(reply.response_type, "ephemeral");
    assert.match(reply.text ?? "", /Play credits\. Can never be redeemed \(maybe\)\./);
    assert.doesNotMatch(reply.text ?? "", /\$/);
  }
});

test("confirming a fresh quote fills and the post shows the new price", async (context) => {
  const { create, quote, press, posts, replies, engine } = fixture(context);
  const market = await create();
  await press("UPLAYER", "market_confirm", await quote("UPLAYER", market.id));
  assert.match(replies.at(-1)?.text ?? "", /^Filled /);
  assert.equal(engine.act("UPLAYER", { kind: "balance" }).balance, 900);
  const yes = engine.act("UPLAYER", { kind: "market", marketId: market.id }).priceBasisPoints.YES / 100;
  assert.notEqual(yes, 50);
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
  const refreshed = confirmValue();
  assert.notEqual(refreshed, original);
  await press("UPLAYER", "market_confirm", refreshed);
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
  assert.doesNotMatch(JSON.stringify(posts[0]), /<!channel>/);
});

test("someone else's job is refused on the job field", async (context) => {
  const { create, errors, posts } = fixture(context);
  assert.equal(await create("Will they leave?", "about-someone-elses-job"), undefined);
  assert.deepEqual(errors[0], {
    response_action: "errors", errors: { job: "Market about someone else's job refused" },
  });
  assert.deepEqual(posts, []);
});

test("bankruptcy is announced in the market channel with the count", async (context) => {
  const { command, posts } = fixture(context);
  await command("bankrupt");
  assert.equal(posts[0].channel, location.channel);
  assert.match(posts[0].text ?? "", /<@UPLAYER>.*Bankruptcy count: 1/);
});

test("missing admin IDs refuse startup by name", async () => {
  await assert.rejects(startSlack({ SLACK_BOT_TOKEN: "token", SLACK_APP_TOKEN: "app", MARKET_CHANNEL_ID: "channel" }), /ADMIN_USER_IDS/);
});

test("market post reference survives reopening the engine", async (context) => {
  const { create, engine, options } = fixture(context);
  const market = await create();
  engine[Symbol.dispose]();
  const reopened = openEngine(options);
  try {
    assert.deepEqual(reopened.act("UCREATOR", { kind: "market", marketId: market.id }).post, location);
  } finally {
    reopened[Symbol.dispose]();
  }
});
