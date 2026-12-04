import assert from "node:assert/strict";
import test from "node:test";
import { renderMarketPage } from "../src/site-market-page.ts";
import { emptyState } from "../src/state.ts";
import type { Market } from "../src/state.ts";

const id = "6e258f57-8cb0-46ef-a16d-fdd45a55ed2d";
const now = Date.parse("2026-12-03T18:00:00Z");
function fixture(overrides: Partial<Market> = {}) {
  const market: Market = {
    id, question: "Will the DJ play Mr. Brightside?", creatorId: "U01", excludedIds: [],
    criteria: "Before 9:00 PM ET", jobDeclaration: "not-about-a-job",
    createdAt: "2026-12-01T18:00:00Z", closeAt: "2026-12-11T18:00:00Z",
    earlyClosed: false, settlement: null, liquidity: 100, outstanding: { YES: 100, NO: 0 },
    positions: { U02: { shares: { YES: 80, NO: 0 }, netCredits: -50 } },
    post: { channel: "C123", ts: "10.01" }, ...overrides,
  };
  return { ...emptyState(), markets: { [id]: market } };
}
const render = (state = fixture(), marketId = id) =>
  renderMarketPage(state, marketId, "U02", new Map(), now, "https://fixture.slack.com/");

test("odds history plots the selected market's trades in log order", () => {
  const state = fixture();
  for (const [marketId, yes] of [[id, 5100], ["other", 8300], [id, 7200], [id, 6400]] as const) {
    state.trades.push({ marketId, at: "2026-12-02T18:00:00Z", userId: "U02",
      trade: "buy", side: "YES", shares: 1, credits: 1, prices: { YES: yes, NO: 10_000 - yes } });
  }
  const body = render(state) ?? "";
  assert.deepEqual([...body.matchAll(/class="trade-point [^"]+"[^>]*>\s*<title>YES ([\d.]+)%/g)]
    .map((match) => match[1]), ["51", "72", "64"]);
  assert.doesNotMatch(body, /Chart starts with the next bet/);
});

test("empty history shows current odds, position, and the Slack action", () => {
  const body = render() ?? "";
  assert.match(body, /Chart starts with the next bet/);
  assert.match(body, /Now 73\.11%/);
  assert.doesNotMatch(body, /class="trade-point /);
  assert.match(body, /Your position[\s\S]*?<b>80<\/b><span>YES shares/);
  assert.match(body, /href="https:\/\/fixture\.slack\.com\/archives\/C123\/p1001"[^>]*>[\s\S]*?Bet in Slack/);
});

test("choice page shows every ranked choice", () => {
  const body = render(fixture({ kind: "choice", choices: ["Alpha", "Beta", "Zeta", "Omega"],
    outstanding: { Alpha: 0, Beta: 20, Zeta: 40, Omega: 60 }, positions: {} })) ?? "";
  assert.deepEqual([...body.matchAll(/class="ch-label">([^<]+)/g)].map((match) => match[1]),
    ["Omega", "Zeta", "Beta", "Alpha"]);
});

test("a malformed saved permalink leaves the market usable", () => {
  const body = render(fixture({ post: { channel: "C123", ts: "\ud800" }, criteria: "<script>" })) ?? "";
  assert.match(body, /&lt;script&gt;/);
  assert.doesNotMatch(body, /<script>|\/archives\/|Bet in Slack/);
});

test("unknown and malformed IDs have no market page", () => {
  assert.equal(render(fixture(), "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"), undefined);
  assert.equal(render(fixture(), "toString"), undefined);
});
