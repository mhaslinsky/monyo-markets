import assert from "node:assert/strict";
import { createHmac, hkdfSync } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import test from "node:test";
import { buyFee, emptyState } from "@monyo-markets/contract";
import type { Quote } from "@monyo-markets/contract";
import { actionCsrf, createBonyoChat, createTradeActions, createTradeRoute, isQuoteFor, signedCookies, TRADE_COOKIE, tradeForms } from "@monyo-markets/site-server";
import { pickBonyoBuyQuip } from "../apps/site/app/(site)/markets/[id]/bonyo-buy-quips.ts";

test("Bonyo's buy quip varies by quote id and repeats for the same id", () => {
  const first = pickBonyoBuyQuip("quote-1");
  assert.notEqual(pickBonyoBuyQuip("quote-2"), first);
  assert.equal(pickBonyoBuyQuip("quote-1"), first);
});

const origin = "https://monyo.example";
const secret = "fixture session secret".repeat(2);
const actionSecret = "fixture action secret".repeat(2);
const session = "fixture-session";
const marketId = "6e258f57-8cb0-46ef-a16d-fdd45a55ed2d";
const time = 1_765_000_000_000;
const quote = (overrides: Partial<Quote> = {}): Quote => ({ id: "quote-1", actorId: "U123", marketId, trade: "buy", side: "YES",
  amount: 50, shares: 66, credits: 50, expiresAt: time + 60_000, ...overrides });
type Reply = [number, object, Record<string, string>?];

type Reader = Parameters<typeof createTradeRoute>[1];
const cached: Reader = () => ({ value: { ...emptyState(), revision: 9 }, fallback: false });

async function fakeBot(context: test.TestContext, replies: Reply[], readState = cached) {
  const key = hkdfSync("sha256", actionSecret, "", "monyo action channel v1", 32);
  const stored = new Map<string, { payload: string; reply: Reply }>();
  const seen: Record<string, unknown>[] = [];
  const server = createServer(async (request, response) => {
    const body = await text(request);
    const signature = createHmac("sha256", Buffer.from(key)).update("v1\nPOST\n/action\n").update(body).digest("hex");
    assert.equal(request.headers["x-action-signature"], signature);
    const { at, ...action } = JSON.parse(body);
    assert.ok(Number.isSafeInteger(at));
    const fields = action.kind === "quote" ? ["actorId", "amount", "kind", "marketId", "requestId", "side", "trade"]
      : ["actorId", "kind", "quoteId", "requestId"];
    assert.deepEqual(Object.keys(action).sort(), fields);
    seen.push(action);
    const payload = JSON.stringify(action);
    const previous = stored.get(action.requestId);
    const reply = previous?.payload === payload ? previous.reply
      : previous ? [409, { kind: "refused", text: "Request reused." }] as Reply : replies.shift() ?? [500, { kind: "failed" }];
    stored.set(action.requestId, { payload, reply });
    response.writeHead(reply[0], reply[2]).end(JSON.stringify(reply[1]));
  }).listen(0, "127.0.0.1");
  context.after(() => server.close());
  await once(server, "listening");
  const config = {
    origin, secret,
    action: { url: new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/action`), secret: actionSecret },
  };
  const logs: string[] = [];
  const route = createTradeRoute(config, readState, () => time,
    line => logs.push(line));
  const forms = tradeForms(secret, () => time);
  const csrf = actionCsrf(secret).token(session);
  async function post(fields: Record<string, string>, { cookie = undefined as string | undefined, headers = {}, user = "U123" } = {}) {
    const body = new URLSearchParams(fields).toString();
    const request = new Request(origin + "/markets/x/trade", {
      method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    const result = await route({ method: "POST", body: request, origin, fetchSite: "same-origin", ...headers },
      { userId: user, session, marketId, cookie });
    const set = result.headers["Set-Cookie"] as string | undefined;
    const value = set?.split(";")[0].split("=")[1];
    return { ...result, value, panel: forms.state(value, user, marketId) };
  }
  const order = { trade: "buy", side: "YES", amount: "50" };
  const quoteForm = () => ({ csrf, request: forms.token(session, marketId), ...order });
  const confirmForm = (id = "quote-1") => ({ csrf, request: forms.token(session, marketId, id) });
  return { post, seen, logs, forms, quoteForm, confirmForm, config };
}

async function chatFixture(context: test.TestContext, replies: Reply[] = []) {
  const { config, seen } = await fakeBot(context, replies);
  const state = emptyState();
  state.players.U123 = { balance: 100, allowancePeriodStart: time, bankruptcyCount: 0, bankruptcyMonth: null };
  state.markets[marketId] = {
    id: marketId, question: "Will the leaves fall?", criteria: "", creatorId: "U456", excludedIds: [],
    jobDeclaration: "not-about-a-job", createdAt: new Date(time - 1000).toISOString(), closeAt: new Date(time + 600_000).toISOString(),
    earlyClosed: false, settlement: null, liquidity: 100, outstanding: { YES: 0, NO: 0 }, positions: {},
  };
  let now = time;
  let modelText = "";
  const chat = createBonyoChat({
    origin, now: () => now, readState: () => state, identify: () => ({ userId: "U123", session }),
    complete: async () => ({ kind: "ok", text: modelText }),
    trades: { secret, actions: createTradeActions(config, () => now, () => {})! },
  });
  const post = (body: object, requestOrigin = origin) => chat(new Request(origin + "/bonyo/chat", {
    method: "POST", headers: { origin: requestOrigin, "content-type": "application/json" }, body: JSON.stringify(body),
  }));
  return {
    post, seen, state, advance: (ms: number) => { now += ms; },
    ask(bet?: object, message = "Put 50 on YES", feeAware?: true) {
      modelText = JSON.stringify({ reply: "I placed it on a made-up market.", bet });
      return post({ message, history: [{ role: "player", text: "I have 100 credits." }], feeAware });
    },
  };
}

const proposal = { marketId, side: "YES", amount: 50 };
const quoted: Reply = [200, { kind: "quoted", quote: quote(), revision: 4 }];
const clarification = "Which market, side, and amount did you mean?";

test("Bonyo shows server market text and the engine quote", async context => {
  const { ask } = await chatFixture(context, [quoted]);
  const result = await ask(proposal);
  assert.equal(result.card?.question, "Will the leaves fall?");
  assert.equal(result.card?.credits, 50);
  assert.equal(result.card?.shares, 66);
  assert.doesNotMatch(result.reply ?? "", /made-up/);
});

test("Bonyo asks for clarification on unknown, invalid or closed buys", async context => {
  const { ask, seen, state } = await chatFixture(context);
  for (const bet of [{ ...proposal, marketId: "missing" }, { ...proposal, side: "MAYBE" },
    { ...proposal, amount: 1.5 }]) {
    const result = await ask(bet);
    assert.deepEqual([result.card, result.reply], [undefined, clarification]);
  }
  state.markets[marketId].earlyClosed = true;
  const result = await ask(proposal);
  assert.deepEqual([result.card, result.reply, seen.length], [undefined, clarification, 0]);
});

test("Bonyo Yes fills once across concurrent requests and a retry", async context => {
  const { ask, post, seen } = await chatFixture(context, [quoted,
    [200, { kind: "filled", quote: quote(), balance: 50, revision: 9 }]]);
  const pending = (await ask(proposal)).card;
  assert.equal(pending?.kind, "quote");
  const yes = { decision: "yes", token: pending.token };
  assert.equal((await post(yes, origin + ".evil.example")).status, 403);
  const results = await Promise.all([post(yes), post(yes)]);
  results.push(await post(yes));
  for (const result of results) assert.equal(result.card?.kind === "filled" && result.card.balance, 50);
  assert.deepEqual(seen.map(action => action.kind), ["quote", "confirm"]);
});

test("Bonyo No and an expired confirmation token place nothing", async context => {
  const { ask, post, seen, advance } = await chatFixture(context, [quoted, quoted]);
  const cancelled = (await ask(proposal)).card;
  assert.equal(cancelled?.kind, "quote");
  assert.equal((await post({ decision: "no", token: cancelled.token })).reply, "Bet cancelled.");
  assert.equal((await post({ decision: "yes", token: cancelled.token })).status, 409);
  const expired = (await ask(proposal)).card;
  assert.equal(expired?.kind, "quote");
  advance(300_000);
  assert.equal((await post({ decision: "yes", token: expired.token })).status, 409);
  assert.deepEqual(seen.map(action => action.kind), ["quote", "quote"]);
});

test("Bonyo model claims cannot create a trade card or receipt", async context => {
  const { ask, seen } = await chatFixture(context);
  const result = await ask();
  assert.deepEqual([result.card, result.reply, seen.length], [undefined, "I can set up a bet for you to confirm.", 0]);
});

test("Bonyo requires a fresh Yes when the engine refreshes the quote", async context => {
  const updated = quote({ id: "quote-2", shares: 60 });
  const { ask, post, seen } = await chatFixture(context, [quoted,
    [200, { kind: "requoted", quote: updated, revision: 4 }],
    [200, { kind: "filled", quote: updated, balance: 50, revision: 9 }]]);
  const pending = (await ask(proposal)).card;
  assert.equal(pending?.kind, "quote");
  const yes = { decision: "yes", token: pending.token };
  const refreshed = (await post(yes)).card;
  assert.equal(refreshed?.kind, "quote");
  assert.equal(refreshed.shares, 60);
  assert.equal((await post(yes)).status, 409);
  assert.equal((await post({ ...yes, token: refreshed.token })).card?.kind, "filled");
  assert.deepEqual(seen.map(action => action.quoteId), [undefined, "quote-1", "quote-2"]);
});

test("Bonyo requires a fee-aware client for fee-bearing quotes, requotes and confirmation", async context => {
  const feeQuote = quote({ id: "quote-2", fee: buyFee(50, 200) });
  const priced: Reply = [200, { kind: "quoted", quote: feeQuote, revision: 4 }];
  const { ask, post, seen } = await chatFixture(context, [priced, quoted,
    [200, { kind: "requoted", quote: feeQuote, revision: 4 }], priced,
    [200, { kind: "filled", quote: feeQuote, balance: 49, revision: 9 }]]);
  const refused = (result: Awaited<ReturnType<typeof post>>) =>
    assert.deepEqual([result.reply, result.card], ["Reload to bet.", undefined]);
  refused(await ask(proposal));
  const free = (await ask(proposal)).card;
  assert.equal(free?.kind, "quote");
  refused(await post({ decision: "yes", token: free.token }));
  const pending = (await ask(proposal, "Put 50 on YES", true)).card;
  assert.ok(pending?.kind === "quote" && pending.fee === 1);
  const yes = { decision: "yes", token: pending.token };
  refused(await post(yes));
  assert.equal(seen.length, 4);
  const filled = (await post({ ...yes, feeAware: true })).card;
  assert.deepEqual([filled?.kind, filled?.fee, filled?.kind === "filled" && filled.balance], ["filled", 1, 49]);
});

test("a quote then confirm fills, and a moved price shows the refreshed quote with a fresh confirm", async context => {
  const bot = await fakeBot(context, [
    [200, { kind: "quoted", quote: quote(), revision: 4 }],
    [200, { kind: "requoted", quote: quote({ id: "quote-2", shares: 60, redeemed: 70 }), revision: 4 }],
    [200, { kind: "filled", quote: quote({ id: "quote-2", shares: 60, redeemed: 70 }), balance: 912, revision: 9 }],
  ]);
  const quoted = await bot.post(bot.quoteForm());
  assert.equal(quoted.status, 303);
  assert.equal(quoted.headers.Location, `/markets/${marketId}#trade`);
  assert.match(quoted.headers["Set-Cookie"] as string, new RegExp(`^${TRADE_COOKIE}=[\\w.-]+; Max-Age=300; Path=/markets/${marketId}; Secure; HttpOnly; SameSite=Lax$`));
  assert.deepEqual(quoted.panel, { kind: "quote", quote: quote(), refreshed: false });
  assert.deepEqual(bot.seen[0], { kind: "quote", actorId: "U123", requestId: bot.seen[0].requestId, marketId, trade: "buy", side: "YES", amount: 50 });

  const refreshed = await bot.post(bot.confirmForm(), { cookie: quoted.value });
  assert.equal(refreshed.panel?.kind === "quote" && refreshed.panel.refreshed, true);
  const filled = await bot.post(bot.confirmForm("quote-2"), { cookie: refreshed.value });
  assert.deepEqual(filled.panel, { kind: "filled", quote: quote({ id: "quote-2", shares: 60, redeemed: 70 }), balance: 912 });
  assert.deepEqual(bot.seen.map(action => action.quoteId), [undefined, "quote-1", "quote-2"]);
});

test("site quotes reject redemption on a sell", () => {
  assert.equal(isQuoteFor(quote({ trade: "sell", redeemed: 1 }), "U123"), false);
});

test("a typed 1.0 quotes one credit, and a fill still shows its receipt when the snapshot is unreadable", async context => {
  const bot = await fakeBot(context, [[200, { kind: "quoted", quote: quote({ amount: 1 }), revision: 4 }],
    [200, { kind: "filled", quote: quote({ amount: 1 }), balance: 999, revision: 9 }]], () => { throw new Error("ENOENT"); });
  await bot.post({ ...bot.quoteForm(), amount: "1.0" });
  assert.equal(bot.seen[0].amount, 1);
  const filled = await bot.post(bot.confirmForm());
  assert.deepEqual([filled.status, filled.headers.Location], [303, `/markets/${marketId}#trade`]);
  assert.deepEqual(filled.panel, { kind: "filled", quote: quote({ amount: 1 }), balance: 999, catchingUp: true });
});

test("refusals, failures and unknown outcomes reach the player as short text", async context => {
  const refusal = (text: string, status = 422): Reply => [status, { kind: "refused", text }];
  const bot = await fakeBot(context, [
    refusal("You can't bet on this market."), refusal("Sell requires a positive share count you hold"),
    refusal("This quote was already used or has expired."), [500, { kind: "failed" }], [500, { kind: "outcome-unknown" }],
    [200, { kind: "quoted", quote: quote({ actorId: "U999" }), revision: 1 }],
  ]);
  const notices = [];
  notices.push((await bot.post(bot.quoteForm())).panel);
  notices.push((await bot.post({ ...bot.quoteForm(), trade: "sell", amount: "999" })).panel);
  const pending = bot.forms.save("U123", marketId, { kind: "quote", quote: quote() }).split(";")[0].split("=")[1];
  notices.push((await bot.post(bot.confirmForm(), { cookie: pending })).panel);
  notices.push((await bot.post(bot.confirmForm(), { cookie: pending })).panel);
  notices.push((await bot.post(bot.confirmForm(), { cookie: pending })).panel);
  notices.push((await bot.post(bot.quoteForm())).panel);
  assert.deepEqual(notices, [
    { kind: "notice", text: "You can't bet on this market." },
    { kind: "notice", text: "Sell requires a positive share count you hold" },
    { kind: "notice", text: "This quote was already used or has expired." },
    { kind: "quote", quote: quote(), notice: "Trade failed. Nothing changed." },
    { kind: "notice", text: "Couldn't confirm the trade. Check your position before trading again." },
    { kind: "notice", text: "Couldn't get a quote. Try again." },
  ]);
  assert.deepEqual(bot.logs.slice(-3), ["Bot trade failed failed status=500", "Bot trade failed outcome-unknown status=500",
    "Bot trade failed bad-response status=200"]);
});

test("a replayed form returns the stored result, and forged or foreign forms never reach the bot", async context => {
  const bot = await fakeBot(context, [[200, { kind: "filled", quote: quote(), balance: 912, revision: 9 }]]);
  const form = bot.confirmForm();
  const first = await bot.post(form);
  const replay = await bot.post(form);
  assert.deepEqual([replay.status, replay.panel], [first.status, first.panel]);
  assert.equal(bot.seen[0].requestId, bot.seen[1].requestId);
  const otherMarket = bot.forms.token(session, "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
  const otherSession = tradeForms(secret, () => time).token("other-session", marketId);
  const [requestId, mac] = bot.forms.token(session, marketId).split(".");
  for (const [fields, options, status] of [
    [{ ...form, csrf: "0".repeat(64) }, {}, 403],
    [form, { headers: { origin: "https://evil.example" } }, 403],
    [form, { headers: { fetchSite: "cross-site" } }, 403],
    [{ ...form, request: otherMarket }, {}, 403],
    [{ ...form, request: otherSession }, {}, 403],
    [{ ...form, request: `${requestId}.quote-9.${mac}` }, {}, 403],
    [{ ...form, side: "YES" }, {}, 400],
    [{ ...bot.quoteForm(), trade: "short" }, {}, 400],
  ] as const) assert.equal((await bot.post(fields, options)).status, status, JSON.stringify(fields));
  const invalid = await bot.post({ ...bot.quoteForm(), amount: "1.5" });
  assert.deepEqual(invalid.panel, { kind: "notice", text: "Enter a whole number above 0." });
  assert.equal(bot.seen.length, 2);
});

test("a pending quote cookie is bound to its player and market and drops notices after 20 seconds", () => {
  let now = time;
  const forms = tradeForms(secret, () => now);
  const value = (state: Parameters<typeof forms.save>[2]) => forms.save("U123", marketId, state).split(";")[0].split("=")[1];
  const pending = value({ kind: "quote", quote: quote() });
  const notice = value({ kind: "notice", text: "Filled" });
  assert.equal(forms.state(pending, "U456", marketId), undefined);
  assert.equal(forms.state(pending, "U123", "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"), undefined);
  assert.equal(forms.state(value({ kind: "quote", quote: quote({ marketId: "other" }) }), "U123", marketId), undefined);
  assert.equal(forms.state(signedCookies("other secret".repeat(4), () => now).sign(TRADE_COOKIE, {}, 1).split(";")[0].split("=")[1], "U123", marketId), undefined);
  now += 20_000;
  assert.deepEqual([forms.state(pending, "U123", marketId)?.kind, forms.state(notice, "U123", marketId)], ["quote", undefined]);
  now += 280_000;
  assert.equal(forms.state(pending, "U123", marketId), undefined);
});


test("Bonyo lets the engine quote a buy when the snapshot predates the allowance", async context => {
  const { ask, seen } = await chatFixture(context, [
    [200, { kind: "quoted", quote: quote({ amount: 101, credits: 101 }), revision: 4 }],
    [422, { kind: "refused", text: "Insufficient credits" }],
  ]);
  assert.equal((await ask({ ...proposal, amount: 101 }, "Put 101 on YES")).card?.credits, 101);
  assert.equal((await ask({ ...proposal, amount: 1000 }, "Put 1,000 on YES")).reply, "Insufficient credits");
  assert.equal(seen.length, 2);
});

test("Bonyo quotes only an amount named in the latest message", async context => {
  const accepted = [["Put 10 on NO", 10], ["put a hundred on yes", 100], ["bet fifty", 50],
    ["put $50 on YES", 50], ["put two hundred fifty on YES", 250], ["put a thousand on YES", 1000]] as const;
  const { ask, seen, advance } = await chatFixture(context, accepted.map(([message, amount]) =>
    [200, { kind: "quoted", quote: quote({ amount, side: message.endsWith("NO") ? "NO" : "YES" }), revision: 4 }]));
  for (const message of ["Put 10 on NO", "Bet on YES", "Put 100.5 on YES"]) {
    const result = await ask({ ...proposal, amount: 100 }, message);
    assert.deepEqual([result.card, result.reply, seen.length], [undefined, "How many credits?", 0]);
  }
  for (const [message, amount] of accepted) {
    advance(60_000);
    const side = message.endsWith("NO") ? "NO" : "YES";
    assert.equal((await ask({ ...proposal, side, amount }, message)).card?.amount, amount);
  }
});
