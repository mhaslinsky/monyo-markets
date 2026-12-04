import assert from "node:assert/strict";
import test from "node:test";
import { renderResults } from "../src/site-results.ts";
import { emptyState } from "../src/state.ts";
import type { Market, State } from "../src/state.ts";

const day = (date: number) => new Date(Date.UTC(2026, 10, date)).toISOString();
const now = Date.parse(day(30));

function market(id: string, overrides: Partial<Market> = {}): Market {
  return {
    id, creatorId: "U01", question: id, criteria: "Criteria", excludedIds: [],
    jobDeclaration: "not-about-a-job", createdAt: day(1), closeAt: day(10), earlyClosed: false,
    settlement: { status: "resolved", winner: "YES", settledAt: day(12) },
    liquidity: 100, outstanding: { YES: 0, NO: 0 }, positions: {}, ...overrides,
  };
}

function render(entries: Market[], trades: State["trades"] = [], errors: string[] = []) {
  const state = { ...emptyState(), trades, markets: Object.fromEntries(entries.map((entry) => [entry.id, entry])) };
  return renderResults(state, "U02", new Map(), now, (id) => errors.push(id));
}

test("results sort by settlement date, then creation date for older records", () => {
  const body = render([
    market("legacy-old", { settlement: { status: "voided" } }),
    market("settled-first", { createdAt: day(1), settlement: { status: "voided", settledAt: day(14) } }),
    market("settled-second", { createdAt: day(2) }),
    market("legacy-new", { createdAt: day(4), settlement: { status: "voided" } }),
    market("open", { settlement: null }),
  ]);
  assert.deepEqual([...body.matchAll(/class="res-q">([^<]+)/g)].map((match) => match[1]),
    ["settled-first", "settled-second", "legacy-new", "legacy-old"]);
  assert.match(body, /href="\/results" class="nav-a is-on" aria-current="page"/);
});

test("the last trade determines the favorite, with creation prices when there are no trades", () => {
  const entries = [
    market("upset", { outstanding: { YES: 42, NO: 80 }, positions: { U02: { shares: { YES: 30, NO: 0 }, netCredits: 8 } } }),
    market("favorite", { settlement: { status: "resolved", winner: "NO", settledAt: day(11) } }),
    market("no-trades", { settlement: { status: "resolved", winner: "NO" } }),
  ];
  const trade = { userId: "U02", trade: "buy", side: "NO", shares: 1, credits: 1 } as const;
  const body = render(entries, [
    { ...trade, marketId: "upset", at: day(9), prices: { YES: 4400, NO: 5600 } },
    { ...trade, marketId: "upset", at: day(8), prices: { YES: 7700, NO: 2300 } },
    { ...trade, marketId: "favorite", at: day(9), prices: { YES: 2300, NO: 7700 } },
  ]);
  assert.deepEqual([...body.matchAll(/class="pill pill-(upset|fav)"/g)].map((match) => match[1]), ["upset", "fav", "fav"]);
  assert.match(body, /Paid out <b>42<\/b> credits to YES holders/);
  assert.match(body, /You won<\/span><b>\+8<\/b>/);
});

test("voided markets show the refund and the viewer's outcome", () => {
  const body = render([market("voided", {
    settlement: { status: "voided" }, positions: { U02: { shares: { YES: 0, NO: 0 }, netCredits: 0 } },
  })]);
  assert.match(body, /class="void-stamp">VOID<\/span>/);
  assert.match(body, /Everyone got their credits back/);
  assert.match(body, /You got your credits back/);
});

test("a malformed stored market cannot hide valid results", () => {
  const errors: string[] = [];
  const body = render([market("broken", { outstanding: null as unknown as Market["outstanding"] }),
    market("safe", { question: "<script> &" })], [], errors);
  assert.deepEqual(errors, ["broken"]);
  assert.match(body, /&lt;script&gt; &amp;/);
  assert.doesNotMatch(body, /<script>/);
  assert.match(body, /Some results couldn't be shown/);
  assert.match(render([]), /No results yet/);
});
