import assert from "node:assert/strict";
import test from "node:test";
import { renderMarketPage } from "../src/site-market-page.ts";
import { emptyState } from "@monyo-markets/contract";
import type { Market } from "@monyo-markets/contract";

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
const render = (state = fixture()) =>
  renderMarketPage(state, id, "U02", new Map(), now, "https://fixture.slack.com/");

test("odds history plots the selected market's trades in log order", () => {
  const state = fixture();
  for (const [marketId, yes] of [[id, 5000], ["other", 8300], [id, 7500], [id, 6250]] as const) {
    state.trades.push({ marketId, at: "2026-12-02T18:00:00Z", userId: "U02",
      trade: "buy", side: "YES", shares: 1, credits: 1, prices: { YES: yes, NO: 10_000 - yes } });
  }
  const body = render(state) ?? "";
  const markers = [...body.matchAll(/class="trade-point yes" cx="([^"]+)" cy="([^"]+)"[^>]*>\s*<title>YES ([\d.]+)%/g)];
  assert.deepEqual(markers.map((match) => match.slice(1)),
    [["28", "92", "50"], ["303", "52", "75"], ["578", "72", "63"]]);
  assert.doesNotMatch(body, /Chart starts with the next bet/);
});

test("empty history shows current odds, position, and the Slack action", () => {
  const body = render() ?? "";
  assert.match(body, /Chart starts with the next bet/);
  assert.match(body, /Now 73%/);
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

test("voided markets keep trade history and show the void box in place of odds", () => {
  const state = fixture({ settlement: { status: "voided" }, outstanding: { YES: 0, NO: 0 }, positions: {} });
  state.trades.push({ marketId: id, at: "2026-12-02T18:00:00Z", userId: "U02",
    trade: "buy", side: "YES", shares: 1, credits: 1, prices: { YES: 7500, NO: 2500 } });
  assert.deepEqual((render(state) ?? "").match(/class="(?:mk-void|tile tile-(?:yes|no)[^"]*|trade-point yes)"|All trades reversed/g),
    ['class="mk-void"', "All trades reversed", 'class="trade-point yes"']);
});

test("an untraded voided market shows no current odds in its chart", () => {
  const body = render(fixture({ settlement: { status: "voided" } })) ?? "";
  assert.deepEqual(body.match(/No recorded trades|Now \d+%|Starts soon|Chart starts with the next bet|class="chart-(?:now|current) /g),
    ["No recorded trades"]);
});

test("a viewer who sold out can still see their net credits", () => {
  const body = render(fixture({ positions: { U02: { shares: { YES: 0, NO: 0 }, netCredits: -24 } } })) ?? "";
  assert.match(body, /<p>No shares<\/p>\s*<div class="mypos-net">\s*<span>Net credits<\/span>\s*<b>-24<\/b>/);
});

test("the market clock carries its close time", () => {
  assert.match(render() ?? "", /class="clock [^"]*" data-close-at="2026-12-11T18:00:00.000Z"/);
});

test("market hero picks art from whole words in fixed order", () => {
  for (const [question, expected] of [
    ["Coffee while the DJ spins vinyl?", "record"], ["Will we get COFFEE?", "coffee"],
    ["Will the train arrive?", "train"], ["Will training finish?", "neutral"], ["", "neutral"],
    ["Record present party sun die hours minutes", "neutral"], ["Will it be sunny?", "sun"],
  ]) {
    assert.equal(render(fixture({ question }))?.match(/data-market-art="([^"]+)"/)?.[1], expected, question);
  }
});

test("every built-in drawing renders as a distinct decorative SVG", () => {
  const arts = ["record", "coffee", "snowflake", "trophy", "pizza", "calendar", "train", "party-popper",
    "microphone", "gift", "football", "basketball", "laptop", "plane", "cake", "dog", "rain", "sun",
    "clock", "dice", "neutral"] as const;
  const drawings = arts.map((art) => {
    const drawing = render(fixture({ art }))?.match(/<svg class="market-art" data-market-art="([^"]+)"[^>]*aria-hidden="true"[^>]*>([\s\S]+?)<\/svg>/);
    assert.equal(drawing?.[1], art);
    assert.match(drawing?.[2] ?? "", /<(path|rect|ellipse|circle) /);
    return drawing?.[2];
  });
  assert.equal(new Set(drawings).size, arts.length);
});
