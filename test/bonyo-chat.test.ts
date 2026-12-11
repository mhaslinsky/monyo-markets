import assert from "node:assert/strict";
import { test } from "node:test";
import { createModelClient, DEFAULT_BUY_FEE_BASIS_POINTS, emptyState } from "@monyo-markets/contract";
import type { Market, ModelRequest, ModelResult } from "@monyo-markets/contract";
import { createBonyoChat } from "@monyo-markets/site-server";

const origin = "https://fixture.example";
const midnight = Date.parse("2026-12-08T05:00:00Z");
const payload = { message: "What's open?", history: [] };

function fixture() {
  let now = midnight - 60_000;
  let result: ModelResult = { kind: "ok", text: "A little leaf told me." };
  const state = emptyState();
  const calls: ModelRequest[] = [];
  const chat = createBonyoChat({
    origin, now: () => now, readState: () => state,
    identify: headers => headers.get("cookie") ? { userId: headers.get("cookie")! } : { status: 401 },
    complete: async request => { calls.push(request); return result; },
  });
  const ask = (body: unknown = payload, headers: Record<string, string> = {}) => chat(new Request(origin + "/bonyo/chat", {
    method: "POST", headers: { origin, cookie: "private-viewer", "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  }));
  return { ask, calls, state, setTime: (time: number) => { now = time; }, returns: (value: ModelResult) => { result = value; } };
}

test("Bonyo requires a session and exact origin", async () => {
  const { ask, calls } = fixture();
  assert.equal((await ask(payload, { cookie: "" })).status, 401);
  assert.equal((await ask(payload, { origin: origin + ".evil.example" })).status, 403);
  assert.equal(calls.length, 0);
});

test("Bonyo refuses oversized bodies and invalid messages or history", async () => {
  const { ask, calls } = fixture();
  assert.equal((await ask({ ...payload, extra: "x".repeat(8192) })).status, 413);
  assert.equal((await ask(payload, { "content-length": "8193" })).status, 413);
  for (const body of [null, {}, { ...payload, message: " " }, { ...payload, message: "x".repeat(501) },
    { ...payload, history: Array(7).fill({ role: "player", text: "Hello" }) }, { ...payload, history: [{ role: "system", text: "Hello" }] }]) {
    assert.equal((await ask(body)).status, 400);
  }
  assert.equal(calls.length, 0);
  assert.equal((await ask({ ...payload, message: "x".repeat(500) })).status, 200);
});

test("Bonyo maps helper outcomes without exposing details", async () => {
  const { ask, returns } = fixture();
  assert.equal((await ask()).reply, "A little leaf told me.");
  returns({ kind: "limited", resetsAt: "private-reset" });
  assert.deepEqual(await ask(), { status: 200, outcome: "nap", reply: "Bonyo's napping. Try again later.", nap: true });
  returns({ kind: "error", reason: "private-error" });
  assert.deepEqual(await ask(), { status: 200, outcome: "error", reply: "I lost my train of thought. Try again." });
});

test("Bonyo grants five requests per player in a rolling minute, including across ET midnight", async () => {
  const { ask, calls, setTime } = fixture();
  setTime(midnight - 1);
  for (let count = 0; count < 5; count++) assert.equal((await ask()).status, 200);
  setTime(midnight);
  assert.equal((await ask()).status, 429);
  assert.equal((await ask(payload, { cookie: "someone-else" })).status, 200);
  setTime(midnight + 59_999);
  assert.equal((await ask()).status, 200);
  assert.equal(calls.length, 7);
});

test("Bonyo grants forty requests per player per Eastern date", async () => {
  const { ask, setTime, calls } = fixture();
  for (let count = 40; count > 0; count--) {
    setTime(midnight - (count + 1) * 60_000);
    assert.equal((await ask()).status, 200);
  }
  setTime(midnight - 1);
  assert.equal((await ask()).status, 429);
  setTime(midnight);
  assert.equal((await ask()).status, 200);
  assert.equal(calls.length, 41);
});

test("Bonyo grounds Haiku in public market fields and shared FAQ and glossary text", async () => {
  const { ask, calls, state } = fixture();
  const market: Market = {
    id: "open", question: "Will the leaves fall?", criteria: "private-criteria", creatorId: "private-creator",
    excludedIds: ["private-excluded"], jobDeclaration: "not-about-a-job",
    createdAt: new Date(midnight - 100_000).toISOString(), closeAt: new Date(midnight).toISOString(),
    earlyClosed: false, settlement: null, liquidity: 100, outstanding: { YES: 0, NO: 0 },
    positions: { "private-investor": { shares: { YES: 20 }, netCredits: 10 } },
  };
  state.markets.open = market;
  state.markets.conditional = { ...market, id: "conditional", question: "Will the trail get covered?",
    condition: { marketId: market.id, outcome: "YES" } };
  state.markets.shipment = { ...market, id: "shipment", question: "How will the shipment arrive?", kind: "choice",
    choices: ["Train", "Truck"], outstanding: { Train: 0, Truck: 0 }, settlement: { status: "resolved", winner: "Train" } };
  state.markets.parlay = { ...market, id: "parlay", question: "Will both picks hit?",
    legs: [{ marketId: market.id, outcome: "YES" }, { marketId: "shipment", outcome: "Train" }] };
  state.markets.closed = { ...market, id: "closed", question: "Closed market", earlyClosed: true };
  state.markets.awaiting = { ...state.markets.closed, id: "awaiting", question: "Will GitHub have an outage?",
    note: { text: "One outage so far", at: market.createdAt } };
  for (let count = 0; count < 20; count++) {
    state.markets[`market-${count}`] = { ...market, id: `market-${count}`, createdAt: new Date(midnight - 200_000).toISOString() };
  }
  await ask({ ...payload, history: [{ role: "player", text: "Hello", userId: "private-id" }] });
  const [call] = calls;
  assert.equal(call.model, "haiku");
  assert.equal(call.maxTokens, 300);
  assert.match(call.system, /up to 100 a week, until you have 2,000.*Play money/);
  assert.ok(call.system.includes(JSON.stringify({ question: "House rules", answer: [
    `Don't bet on a market you can change the result of. Creators list those people as "can't bet".`,
    "If someone in the game changes the result anyway, moderators decide the market as if they hadn't. At the Dec 10 All Hands, the first question came from a player, so it didn't count.",
    "No betting on confidential company information: things you know from work that aren't public. Public chatter and your own read are fine.",
    "Teaming up to hand another player credits isn't allowed. Moderators reverse it.",
    "Markets can't bet on other markets' odds. Anyone can move another market's price for a few credits and sell straight back.",
    ...(DEFAULT_BUY_FEE_BASIS_POINTS ? [`Buys add a ${DEFAULT_BUY_FEE_BASIS_POINTS / 100}% fee, rounded up to a minimum of 1 credit. Sells have no fee. Results are after fees.`] : []),
  ].join("\n") })), "the model sees all House rules");
  assert.match(call.system, /Will the leaves fall.*"label":"YES","percent":"50".*Dec 8, 12:00 AM ET/);
  const marketData = call.system.split("\nOpen markets: ")[1];
  const markets = JSON.parse(marketData);
  assert.match(call.system, /Status notes for markets awaiting results: .*"One outage so far","updated":"[^"]+ ET"/);
  assert.doesNotMatch(marketData, /One outage so far/);
  assert.equal(markets.length, 20);
  assert.deepEqual(markets.find((entry: { question: string }) => entry.question === "Will the trail get covered?")?.condition,
    { question: market.question, outcome: "YES", status: "pending" });
  assert.deepEqual(markets.find((entry: { question: string }) => entry.question === "Will both picks hit?")?.legs, [
    { question: market.question, outcome: "YES", status: "pending" },
    { question: "How will the shipment arrive?", outcome: "Train", status: "met" },
  ]);
  assert.doesNotMatch(call.system + call.prompt, /private-|Closed market/);
  assert.deepEqual(JSON.parse(call.prompt), { ...payload, history: [{ role: "player", text: "Hello" }] });
});

test("Aborting a Bonyo request aborts the upstream model fetch", async () => {
  const fetching = Promise.withResolvers<AbortSignal>();
  const finish = Promise.withResolvers<Response>();
  const { complete } = createModelClient({ baseUrl: origin, token: "fixture", fetch: async (_url, options) => {
    fetching.resolve(options?.signal!);
    return finish.promise;
  } });
  const chat = createBonyoChat({ origin, complete, readState: emptyState, identify: () => ({ userId: "viewer" }) });
  const controller = new AbortController();
  const pending = chat(new Request(origin + "/bonyo/chat", {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(payload), signal: controller.signal,
  }));
  const upstream = await fetching.promise;
  controller.abort();
  finish.resolve(Response.json({ text: "A leaf." }));
  await pending;
  assert.equal(upstream.aborted, true);
});


test("Bonyo unwraps fenced JSON and accepts a long reply with a null bet", async () => {
  const { ask, returns } = fixture();
  const long = "leaf ".repeat(120);
  returns({ kind: "ok", text: '```json\n' + JSON.stringify({ reply: long, bet: null }) + '\n```' });
  assert.equal((await ask()).reply, long.slice(0, 500));
  returns({ kind: "ok", text: '{"reply": broken, "marketId": "hidden"}' });
  assert.equal((await ask()).reply, "I lost my train of thought. Try again.");
});

test("Bonyo preserves ordinary talk about bets and fills", async () => {
  const { ask, returns } = fixture();
  const reply = "I bet you're wondering what happens once a trade is filled.";
  returns({ kind: "ok", text: reply });
  assert.equal((await ask()).reply, reply);
});

test("Bonyo extracts replies after a preamble and hides model markup and IDs", async () => {
  const { ask, returns } = fixture();
  const marketId = "6e258f57-8cb0-46ef-a16d-fdd45a55ed2d";
  const wrapped = JSON.stringify({ reply: 'It says "{snow}".', bet: null });
  for (const text of ['Sure! ```json ' + wrapped + ' ```', "Here you go: " + wrapped]) {
    returns({ kind: "ok", text });
    assert.equal((await ask()).reply, 'It says "{snow}".');
  }
  for (const text of [JSON.stringify({ reply: "Market " + marketId, bet: null }),
    'Sure: {"marketId": invalid}', JSON.stringify({ reply: 'Look: {"bet":null}' })]) {
    returns({ kind: "ok", text });
    assert.equal((await ask()).reply, "I lost my train of thought. Try again.");
  }
});

test("Bonyo replaces unsupported fill claims and keeps ordinary explanations", async () => {
  const { ask, returns } = fixture();
  for (const text of ["Your bet's been placed.", "Your trade’s been filled.", "Your bet is now placed.", "Bet placed!"]) {
    returns({ kind: "ok", text });
    assert.equal((await ask()).reply, "I can set up a bet for you to confirm.");
  }
  const text = "When a bet is placed you get shares.";
  returns({ kind: "ok", text });
  assert.equal((await ask()).reply, text);
});
