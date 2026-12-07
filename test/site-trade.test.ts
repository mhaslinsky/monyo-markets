import assert from "node:assert/strict";
import { createHmac, hkdfSync } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import test from "node:test";
import { emptyState } from "@monyo-markets/contract";
import type { Quote } from "@monyo-markets/contract";
import { actionCsrf, createTradeRoute, isQuoteFor, signedCookies, TRADE_COOKIE, tradeForms } from "@monyo-markets/site-server";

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
  return { post, seen, logs, forms, quoteForm, confirmForm };
}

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

test("site quotes reject malformed and inapplicable redemptions", () => {
  for (const redeemed of [null, "1", 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(isQuoteFor({ ...quote(), redeemed }, "U123"), false);
  }
  for (const overrides of [{ trade: "sell" }, { marketKind: "choice" }] as const) {
    assert.equal(isQuoteFor(quote({ ...overrides, redeemed: 1 }), "U123"), false);
  }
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
