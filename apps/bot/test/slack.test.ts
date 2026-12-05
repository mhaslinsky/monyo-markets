import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { App, webApi } from "@slack/bolt";
import type { types, ViewErrorsResponseAction, ViewStateValue } from "@slack/bolt";
import { openEngine } from "../src/engine/index.ts";
import { themes } from "@monyo-markets/contract";
import { marketHandlers } from "../src/slack/index.ts";
import { marketList, marketPost } from "../src/slack/index.ts";
import { openSlackMarket, slackConfig, startSlack } from "../src/slack/index.ts";
import { emptyState, parseState } from "@monyo-markets/contract";

const now = Date.parse("2026-12-03T15:00:00Z");
const location = { channel: "CMARKETS", ts: "1234.5678" };
const noop = async () => {};
const channelMembers = ["UCREATOR", "UPLAYER", "UOTHER"];

function fixture(context: TestContext, members: webApi.WebClient["conversations"]["members"] = async () => ({ ok: true, members: channelMembers }), schedule?: Parameters<typeof marketHandlers>[0]["schedule"]) {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-slack-"));
  let clock = 0;
  const options = { dataDir, now: () => now, adminIds: ["UENV"], bankruptcyThreshold: 1001 };
  writeFileSync(join(dataDir, "state.json"), JSON.stringify({ ...emptyState(), admins: ["UADMIN"] }));
  const posts: { text?: string; blocks?: (types.Block | types.KnownBlock)[]; channel: string }[] = [];
  const replies: { text?: string; blocks?: (types.Block | types.KnownBlock)[]; response_type?: string }[] = [];
  const views: types.View[] = [];
  const errors: (ViewErrorsResponseAction | undefined)[] = [];
  const logs: string[] = [];
  const failures = { post: false };
  const { engine, handlers } = openSlackMarket(options, {
    schedule, membershipClient: { members }, monotonicNow: () => clock, marketChannel: location.channel, log: (message) => { logs.push(message); },
    client: {
      chat: {
        postMessage: async (post) => { if (failures.post) throw new Error("Slack unavailable"); posts.push(post); return { ok: true, ...location }; },
        update: async (post) => { posts.push(post); return { ok: true }; },
        postEphemeral: async (post) => { replies.push({ text: "text" in post ? post.text : undefined, blocks: "blocks" in post ? post.blocks : undefined }); return { ok: true }; },
      },
      views: { open: async ({ view }) => { views.push(view); return { ok: true }; } },
      conversations: { open: async () => ({ ok: true, channel: { id: "DADMIN" } }) },
    },
  });
  context.after(() => { engine[Symbol.dispose](); rmSync(dataDir, { recursive: true, force: true }); });
  let nextId = 0;
  const ack = context.mock.fn(noop);
  const interaction = (actorId: string) => ({ actorId, ...location, interactionId: String(++nextId), triggerId: "trigger-test", ack });
  const respond = async (reply: typeof replies[number]) => { replies.push(reply); };
  const submission = (actorId: string, private_metadata: string, values: Record<string, ReturnType<typeof field>>) => ({
    ...interaction(actorId), view: { private_metadata, state: { values } },
    ack: async (response?: ViewErrorsResponseAction) => { errors.push(response); },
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
  return { ack, create, quote, confirmValue, press, command, posts, replies, views, errors, handlers, submission, engine, options, logs, failures, advance: (ms: number) => { clock += ms; } };
}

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
  const { command, views } = fixture(context);
  await command("create");
  assert.deepEqual(views[0].blocks.map((block) => block.block_id), ["question", "criteria", "close", "marketKind", "choices", "job", "excluded"]);
  assert.equal((views[0].blocks.find((block) => block.block_id === "close") as types.InputBlock).label.text, "Betting closes");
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
    ...creationFields("Weather?", "not-about-a-job"),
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
  assert.match(errors.at(-1)?.errors?.winner ?? "", /Join/);
  await handlers.submitResolve(submission("UCREATOR", private_metadata, { winner: selection("<!channel>") }));
  assert.match(posts.at(-1)?.text ?? "", /Resolved: &lt;!channel&gt;/);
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
  assert.match(posts.at(-1)?.text ?? "", /Betting closes .* ET/);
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

test("someone else's job is refused on the job field", async (context) => {
  const { create, errors } = fixture(context);
  assert.equal(await create("Will they leave?", "about-someone-elses-job"), undefined);
  assert.deepEqual(errors[0], {
    response_action: "errors", errors: { job: "Market about someone else's job refused" },
  });
});

test("bankruptcy is announced in the market channel with the count", async (context) => {
  const { command, posts } = fixture(context);
  await command("bankrupt");
  assert.match(`${posts[0].channel} ${posts[0].text}`, /CMARKETS <@UPLAYER>.*Bankruptcy count: 1/);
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

for (const membershipFailure of [false, true]) test(`${membershipFailure ? "Slack membership startup failure" : "Bolt initialization failure"} stops startup by name before Socket Mode`, async (context) => {
  const { options } = fixture(context);
  context.mock.method(webApi.WebClient.prototype, "apiCall", async () => ({ ok: false, error: "missing_scope" }));
  context.mock.method(App.prototype, "init", membershipFailure ? noop : async () => { throw new Error("invalid_auth"); });
  context.mock.method(App.prototype, "start", async () => { throw new Error("Socket Mode started"); });
  const env = startupEnv(mkdtempSync(join(options.dataDir, "startup-")));
  await assert.rejects(startSlack(env), membershipFailure ? /Slack channel membership initialization failed: missing_scope.*groups:read.*channels:read.*reinstall.*invite the bot/ : /Slack initialization failed: invalid_auth/);
});

test("an occupied action port leaves Bolt running and able to stop", async (context) => {
  const { options } = fixture(context);
  const server = createServer().listen(0);
  context.after(() => server[Symbol.asyncDispose]());
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  context.mock.method(webApi.WebClient.prototype, "apiCall", async () => ({ ok: true, members: channelMembers }));
  context.mock.method(App.prototype, "init", noop);
  const start = context.mock.method(App.prototype, "start", noop);
  const stop = context.mock.method(App.prototype, "stop", noop);
  const exit = context.mock.method(process, "exit", () => undefined as never);
  const log = context.mock.method(console, "error", () => {});
  const env = { ...startupEnv(join(options.dataDir, "occupied")), ACTION_PORT: String(address.port), ACTION_SECRET: "test".repeat(8) };
  await startSlack(env, options.now);
  const shutdown = process.listeners("SIGTERM").at(-1);
  assert(shutdown);
  context.after(() => { process.off("SIGTERM", shutdown); process.off("SIGINT", shutdown); });
  assert.equal(start.mock.callCount(), 1);
  assert.deepEqual(log.mock.calls.map(({ arguments: [message] }) => message), ["Action listener unavailable. Slack will start."]);
  await Reflect.apply(shutdown, undefined, []);
  assert.equal(stop.mock.callCount(), 1);
  assert.deepEqual(exit.mock.calls[0]?.arguments, [undefined]);
});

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

test("a refused exclusion press leaves state unchanged", async (context) => {
  const { create, press, options, replies, advance } = fixture(context);
  const { id } = await create();
  const path = join(options.dataDir, "state.json");
  const before = readFileSync(path);
  advance(60_000);
  await press("UOUTSIDE", "market_exclude", id);
  assert.match(replies.at(-1)?.text ?? "", /Only the creator or an admin/);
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
  else if (entry === "question") await handlers.submitCreate(submission(actor, location.channel, creationFields("Will it ship?", "not-about-a-job")));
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
const creationFields = (question: string, job: string) => ({
  question: field({ value: question }), criteria: field({ value: "Release published" }),
  close: field({ selected_date_time: now / 1000 + 3600 }), job: selection(job),
});
