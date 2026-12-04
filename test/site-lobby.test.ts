import assert from "node:assert/strict";
import test from "node:test";
import { renderLobby } from "../src/site-lobby.ts";
import { parseDirectory } from "../src/site-snapshots.ts";
import { emptyState } from "../src/state.ts";
import type { Market } from "../src/state.ts";

const workspaceUrl = "https://fixture.slack.com/";
const now = Date.parse("2026-12-03T18:00:00Z");
const hours = (value: number) => new Date(now + value * 3_600_000).toISOString();

function market(id: string, overrides: Partial<Market> = {}): Market {
  return {
    id, question: id, creatorId: "U01", excludedIds: [], criteria: "Criteria",
    jobDeclaration: "not-about-a-job", createdAt: hours(-96), closeAt: hours(72),
    earlyClosed: false, settlement: null, liquidity: 100, outstanding: { YES: 0, NO: 0 },
    positions: {}, ...overrides,
  };
}

function render(entries: Market[], profiles: ReadonlyMap<string, { name: string; image: string | null }> = new Map()) {
  return renderLobby({ ...emptyState(), markets: Object.fromEntries(entries.map((entry) => [entry.id, entry])) },
    "U02", profiles, now, workspaceUrl);
}

test("lobby status follows close time and settlement", () => {
  const body = render([
    market("live"), market("soon", { closeAt: hours(71), createdAt: hours(-47) }),
    market("closed", { closeAt: hours(0) }), market("early", { earlyClosed: true, closeAt: hours(2), question: "Early market" }),
    market("settled", { settlement: { status: "resolved", winner: "YES" } }),
    market("void", { settlement: { status: "voided" } }),
  ]);
  assert.deepEqual([...body.matchAll(/<article class="mkt is-(\w+)"/g)].map((match) => match[1]),
    ["soon", "live", "locked", "locked"]);
  assert.match(body, />Live<\/span>/);
  assert.match(body, />Closing soon<\/span>/);
  assert.match(body, />Awaiting result<\/span>/);
  assert.match(body, />Closed early<\/span>[\s\S]*?<h3 class="mkt-q">Early market<\/h3>/);
  assert.match(body, />New<\/span>/);
  assert.doesNotMatch(body, /<h3 class="mkt-q">(?:settled|void)<\/h3>/);
});

test("choice rows rank by current price", () => {
  const body = render([market("choice", {
    kind: "choice", closeAt: hours(-1), choices: ["Lower", "Higher"], outstanding: { Lower: 0, Higher: 100 },
  })]);
  assert.deepEqual([...body.matchAll(/class="ch-label">([^<]+)/g)].map((match) => match[1]), ["Higher", "Lower"]);
});

test("market text and profile names are escaped", () => {
  const body = render([market("escape", { question: '<script>"&', excludedIds: ["U01"] })],
    new Map([["U01", { name: "<Sam & Co>", image: null }]]));
  assert.match(body, /&lt;script&gt;&quot;&amp;/);
  assert.match(body, /Can&#39;t bet: &lt;Sam &amp; Co&gt;/);
  assert.doesNotMatch(body, /<script>|<Sam/);
});

test("missing and malformed profiles fall back to the user ID", () => {
  for (const profiles of [undefined, [], { U01: { name: 42, image: null } }]) {
    const directory = parseDirectory(Buffer.from(JSON.stringify({
      version: 1, channel: "C01", updatedAt: hours(0), memberIds: ["U01"], profiles,
    })));
    assert.ok(directory.members.has("U01"));
    const body = render([market("fallback")], directory.profiles);
    assert.match(body, /by U01/);
    assert.match(body, /aria-hidden="true">U0<\/span><span>by U01<\/span>/);
  }
});

test("open cards sort by most recent trade, then creation time", () => {
  const entries = [market("older", { createdAt: hours(-4) }), market("newer", { createdAt: hours(-3) }),
    market("latest-trade"), market("earlier-trade")];
  const state = { ...emptyState(), markets: Object.fromEntries(entries.map((entry) => [entry.id, entry])) };
  for (const [marketId, offset] of [["latest-trade", -1], ["earlier-trade", -2], ["latest-trade", -3]] as const) {
    state.trades.push({ marketId, at: hours(offset), userId: "U02", trade: "buy", side: "YES",
      shares: 1, credits: 1, prices: { YES: 5000, NO: 5000 } });
  }
  const body = renderLobby(state, "U02", new Map(), now, workspaceUrl);
  assert.deepEqual([...body.matchAll(/<h3 class="mkt-q">([^<]+)/g)].map((match) => match[1]),
    ["latest-trade", "earlier-trade", "newer", "older"]);
});

test("binary odds preserve basis-point precision and exact payouts", () => {
  const body = render([
    market("near-even", { liquidity: 50, outstanding: { YES: 1, NO: 0 } }),
    market("near-certain", { liquidity: 1_000, outstanding: { YES: 7600, NO: 0 } }),
  ]);
  assert.deepEqual([...body.matchAll(/class="tile-px">([\d.]+)<small>%/g)].map((match) => match[1]),
    ["50.5", "49.5", "50.5", "49.5", "99.95", "0.05"]);
  assert.match(body, /pays 2000\.00x/);
  assert.match(body, /NO 0\.05%/);
});

test("only posted markets link to their Slack message permalink", () => {
  const body = render([market("unposted"), market("posted", {
    closeAt: hours(-1), post: { channel: "C123", ts: "1764684600.000200" },
  })]);
  assert.deepEqual([...body.matchAll(/href="(https:\/\/[^"]+)"/g)].map((match) => match[1]),
    ["https://fixture.slack.com/archives/C123/p1764684600000200"]);
});

test("choice ties have no favorite", () => {
  const body = render([market("tied", {
    kind: "choice", choices: ["First", "Second"], outstanding: { First: 0, Second: 0 },
  })]);
  assert.doesNotMatch(body, /class="ch-fav"/);
});

test("future destinations are visibly disabled and have no links", () => {
  const body = render([]);
  assert.doesNotMatch(body, /href="\/(results|leaderboard|me)"/);
  assert.deepEqual([...body.matchAll(/aria-disabled="true">.*?<span>(Results|Leaderboard|Me)<\/span>/gs)]
    .map((match) => match[1]), ["Results", "Leaderboard", "Me", "Results", "Leaderboard", "Me"]);
});

test("names survive missing or rejected images", () => {
  const directory = parseDirectory(Buffer.from(JSON.stringify({
    version: 1, channel: "C01", updatedAt: hours(0), memberIds: ["U01"],
    profiles: { U01: { name: "Sam", image: "http://example.com/photo" }, U02: { name: "Jamie" } },
  })));
  assert.deepEqual([...directory.profiles.values()], [{ name: "Sam", image: null }, { name: "Jamie", image: null }]);
});

test("malformed stored links leave the lobby usable", () => {
  const valid = market("6e258f57-8cb0-46ef-a16d-fdd45a55ed2d", {
    question: "Valid market", post: { channel: "C123", ts: "10.01" },
  });
  const body = render([valid,
    market("bad-ts", { post: { channel: "C123", ts: "invalid" } }),
    market("bad-channel", { post: { channel: "\ud800", ts: "10.01" } }),
    market("\ud800", { question: "Bad market ID" }),
  ]);
  assert.deepEqual([...body.matchAll(/<h3 class="mkt-q">.*?(Valid market|bad-ts|bad-channel|Bad market ID)/g)]
    .map((match) => match[1]), ["Valid market", "bad-ts", "bad-channel", "Bad market ID"]);
  assert.deepEqual([...new Set([...body.matchAll(/href="([^"]*(?:archives\/|markets\/)[^"]+)"/g)]
    .map((match) => match[1]))], ["/markets/" + valid.id, workspaceUrl + "archives/C123/p1001"]);
});

test("zero-price outcomes show a dash and excluded viewers can only open Slack", () => {
  const body = render([market("excluded", {
    liquidity: 1, outstanding: { YES: 20, NO: 0 }, excludedIds: ["U02"],
    post: { channel: "C123", ts: "10.01" },
  })]);
  assert.match(body, /pays –<\/span>[\s\S]*?class="tile-px">0<small>%/);
  assert.doesNotMatch(body, /Infinity|Bet in Slack/);
  assert.match(body, /Open in Slack<\/a>/);
});

test("a card render failure leaves other cards and a visible notice", () => {
  const fault = new Error("Creator profile lookup failed");
  const profiles = new Map([["UBROKEN", { get name(): string { throw fault; }, image: null }]]);
  const errors: [string, unknown][] = [];
  const survivor = market("survivor");
  const broken = market("broken", { creatorId: "UBROKEN" });
  const body = renderLobby({ ...emptyState(), markets: { survivor, broken } }, "U02", profiles, now, workspaceUrl,
    (id, error) => errors.push([id, error]));
  assert.deepEqual([...body.matchAll(/<h3 class="mkt-q">([^<]+)/g)].map((match) => match[1]), ["survivor"]);
  assert.match(body, />1 market couldn&#39;t be shown\.<\/p>/);
  assert.deepEqual(errors, [["broken", fault]]);
});

test("extra outstanding fields do not change share totals or the YES split", () => {
  const body = render([market("extra-shares", { outstanding: { YES: 7, NO: 3, extra: 20 } })]);
  assert.match(body, /<b>10<\/b> shares in play<span class="mkt-split"><i> · <\/i>70% on YES/);
});
