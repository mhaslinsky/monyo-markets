import assert from "node:assert/strict";
import test from "node:test";
import { remainingParts, renderLobby } from "../src/site-lobby.ts";
import { parseDirectory } from "@monyo-markets/site-server";
import { emptyState } from "@monyo-markets/contract";
import type { Market } from "@monyo-markets/contract";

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

test("ticker fills both halves and exposes each question once", () => {
  const shortQuestions = Array.from({ length: 10 }, (_, index) => `Win ${index}?`);
  for (const questions of [shortQuestions.slice(0, 1), shortQuestions]) {
    const ancestors: { hidden: boolean; copy: boolean }[] = [];
    const readable: string[] = [], firstHalf: string[] = [], copy: string[] = [];
    for (const [tag, closing, question] of render(questions.map((title) => market(title)))
      .matchAll(/<([/]?)(?:div|span)\b[^>]*>([^<]*)/g)) {
      if (closing) { ancestors.pop(); continue; }
      const hidden = tag.includes(' aria-hidden="true"');
      ancestors.push({ hidden, copy: hidden && tag.includes(' class="ticker-dup"') });
      if (!tag.startsWith('<span class="tk-q">')) continue;
      (ancestors.some((parent) => parent.copy) ? copy : firstHalf).push(question);
      if (!ancestors.some((parent) => parent.hidden)) readable.push(question);
    }
    assert.deepEqual(readable.sort(), questions);
    const halfWidth = firstHalf.reduce((width, question) => width + 58 + 6 * (question.length + "YES 50%NO 50%".length), 0);
    assert.ok(halfWidth >= 2800, `Estimated half width was ${halfWidth} px for ${questions.length} markets`);
    assert.deepEqual(firstHalf.toSorted(), questions.flatMap((title) => Array(firstHalf.length / questions.length).fill(title)));
    assert.deepEqual(copy, firstHalf);
  }
});

test("empty ticker shows one placeholder and no copy", () => {
  const body = render([]);
  assert.equal(body.match(/<span class="tk">No markets<\/span>/g)?.length, 1);
  assert.doesNotMatch(body, /aria-hidden="true" class="ticker-dup"/);
});

test("lobby status follows close time and settlement", () => {
  const body = render([
    market("live"), market("soon", { closeAt: hours(71), createdAt: hours(-47) }),
    market("closed", { closeAt: hours(0) }), market("early", { earlyClosed: true, closeAt: hours(2), question: "Early market" }),
    market("settled", { settlement: { status: "resolved", winner: "YES" } }),
    market("void", { settlement: { status: "voided" } }),
  ]);
  const cards = [...body.matchAll(/<article class="mkt is-(\w+)"[\s\S]*?<\/article>/g)];
  assert.deepEqual(cards.map(([card, status]) => {
    return [status, card.match(/<h3 class="mkt-q">([^<]+)/)?.[1],
      [...card.matchAll(/>(Live|Closing soon|Awaiting result|Closed early|New)<\/span>/g)].map((match) => match[1])];
  }), [
    ["soon", "soon", ["Closing soon", "New"]],
    ["live", "live", ["Live"]],
    ["locked", "closed", ["Awaiting result"]],
    ["locked", "Early market", ["Awaiting result", "Closed early"]],
  ]);
});

test("choice rows rank by current price", () => {
  const body = render([market("choice", {
    kind: "choice", closeAt: hours(-1), choices: ["Alpha", "Zulu"], outstanding: { Alpha: 0, Zulu: 100 },
  })]);
  assert.deepEqual([...body.matchAll(/class="ch-label">([^<]+)/g)].map((match) => match[1]), ["Zulu", "Alpha"]);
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
    market("latest-trade", { createdAt: hours(-96) }), market("earlier-trade", { createdAt: hours(-5) })];
  const state = { ...emptyState(), markets: Object.fromEntries(entries.map((entry) => [entry.id, entry])) };
  for (const [marketId, offset] of [["latest-trade", -1], ["earlier-trade", -2], ["latest-trade", -3]] as const) {
    state.trades.push({ marketId, at: hours(offset), userId: "U02", trade: "buy", side: "YES",
      shares: 1, credits: 1, prices: { YES: 5000, NO: 5000 } });
  }
  const body = renderLobby(state, "U02", new Map(), now, workspaceUrl);
  assert.deepEqual([...body.matchAll(/<h3 class="mkt-q">([^<]+)/g)].map((match) => match[1]),
    ["latest-trade", "earlier-trade", "newer", "older"]);
});

test("binary odds round display odds and preserve exact payouts", () => {
  const body = render([
    market("near-even", { liquidity: 50, outstanding: { YES: 1, NO: 0 } }),
    market("near-certain", { liquidity: 1_000, outstanding: { YES: 7600, NO: 0 } }),
  ]);
  assert.deepEqual([...body.matchAll(/class="tile-px">([^<]+)<small>%/g)].map((match) => match[1]),
    ["51", "50", "51", "50", "100", "&lt;1"]);
  assert.match(body, /pays 2000\.00x/);
  assert.match(body, /NO &lt;1%/);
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

test("both nav bars link to Results and Me, and the balance links to Me", () => {
  const body = render([]);
  assert.equal([...body.matchAll(/href="\/me"/g)].length, 3);
  assert.equal([...body.matchAll(/href="\/results"/g)].length, 2);
  assert.match(body, /<a class="wallet" href="\/me">/);
});

test("lobby links to the leaderboard without marking it current", () => {
  const body = render([]);
  assert.equal([...body.matchAll(/<a href="\/leaderboard"/g)].length, 2);
  assert.doesNotMatch(body, /<a href="\/leaderboard"[^>]*aria-current/);
  assert.equal([...body.matchAll(/<a href="\/"[^>]*aria-current="page"/g)].length, 2);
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

test("Most action counts recent trades on open markets and breaks ties by latest trade", () => {
  const entries = [market("leader"), market("challenger"), market("closed", { closeAt: hours(0) })];
  const state = { ...emptyState(), markets: Object.fromEntries(entries.map((entry) => [entry.id, entry])) };
  const addTrade = (marketId: string, at: string) => state.trades.push({
    marketId, at, userId: "U02", trade: "buy", side: "YES", shares: 1, credits: 1, prices: { YES: 5000, NO: 5000 },
  });
  const tagged = () => [...renderLobby(state, "U02", new Map(), now, workspaceUrl)
    .matchAll(/>Most action<\/span>[\s\S]*?<h3 class="mkt-q">([^<]+)/g)].map((match) => match[1]);
  for (const offset of [-25, 1]) addTrade("challenger", hours(offset));
  addTrade("challenger", "invalid");
  for (const offset of [-1, -2, -3]) addTrade("closed", hours(offset));
  assert.deepEqual(tagged(), []);
  addTrade("leader", hours(-24));
  addTrade("leader", hours(-3));
  addTrade("challenger", hours(-1));
  assert.deepEqual(tagged(), ["leader"]);
  addTrade("challenger", hours(-4));
  assert.deepEqual(tagged(), ["challenger"]);
});

test("Longshot includes exact 10.00% and excludes 10.43% and closed markets", () => {
  const priced = (id: string, gap: number, closeAt = hours(72)) => market(id, {
    liquidity: 1000, outstanding: { YES: gap, NO: 0 }, closeAt,
  });
  assert.deepEqual([...render([priced("ten", 2197), priced("over-ten", 2150), priced("closed", 2197, hours(0))])
    .matchAll(/>Longshot<\/span>[\s\S]*?<h3 class="mkt-q">([^<]+)/g)].map((match) => match[1]), ["ten"]);
});

test("the featured clock carries its close time", () => {
  assert.ok(render([market("live")]).includes(`class="clock" data-close-at="${hours(72)}"`));
});

test("remaining time splits into four units and clamps at zero", () => {
  assert.deepEqual([remainingParts(90_123_999), remainingParts(0), remainingParts(-1000)], [
    { days: 1, hours: 1, minutes: 2, seconds: 3 },
    ...Array.from({ length: 2 }, () => ({ days: 0, hours: 0, minutes: 0, seconds: 0 })),
  ]);
});

test("art override appears only on the featured lobby card", () => {
  const featured = { ...market("featured", { question: "Will it rain?", closeAt: hours(2) }), art: "sun" as const };
  const body = render([featured, market("other", { question: "Will it snow?" })]);
  assert.deepEqual(body.match(/data-market-art="[^"]+"/g), ['data-market-art="sun"']);
  assert.match(body, /<article class="feature"[^>]*>[\s\S]*?data-market-art="sun"[\s\S]*?<\/article>/);
});
