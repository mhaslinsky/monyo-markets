import assert from "node:assert/strict";
import test from "node:test";
import { STYLESHEET } from "../src/site-lobby-style.ts";
import { allowedThemeTokens } from "@monyo-markets/contract";
import { renderResults } from "../src/site-results.ts";
import { emptyState } from "@monyo-markets/contract";
import type { Market } from "@monyo-markets/contract";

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

function render(entries: Market[], errors: string[] = []) {
  const state = { ...emptyState(), markets: Object.fromEntries(entries.map((entry) => [entry.id, entry])) };
  return renderResults(state, "U02", new Map(), now, (id) => errors.push(id));
}

test("Results winner signals use colors themes cannot override", () => {
  const rules = [
    [/^\.res-win\{([^}]*)\}/m, ["--win-fill"]],
    [/^\.res-ribbon\{([^}]*)\}/m, ["--win"]],
    [/^\.rc-win\{([^}]*)\}/m, ["--win-fill"]],
    [/^\.rc-tag\{([^}]*)\}/m, ["--win-fill"]],
    [/^\.rc-crown\{([^}]*)\}/m, ["--win"]],
    [/^\.res\.is-won\{([^}]*)\}/m, ["--win-line"]],
    [/^\.stamp\{([^}]*)\}/m, ["--win-fill"]],
    [/^\.res-paid b\{([^}]*)\}/m, ["--mono", "--win"]],
    [/^\.confetti\{([^}]*)\}/m, ["--win-fill", "--yes-fill", "--hype-2"]],
    [/^\.p-results \.pill-final\{([^}]*)\}/m, ["--win-fill"]],
  ] as const;
  const allowed = new Set<string>(allowedThemeTokens);
  for (const [selector, expected] of rules) {
    const rule = STYLESHEET.match(selector)?.[1];
    assert.ok(rule, `Missing rule: ${selector}`);
    const tokens = [...new Set([...rule.matchAll(/var\((--[\w-]+)\)/g)].map(([, token]) => token))];
    assert.deepEqual(tokens, expected, selector.source);
    assert.ok(tokens.every((token) => !allowed.has(token)), selector.source);
  }
});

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

test("legacy results use retained closing odds and show payouts and net winnings", () => {
  const body = render([
    market("upset", { outstanding: { YES: 42, NO: 80 },
      positions: { U02: { shares: { YES: 30, NO: 0 }, netCredits: 8 } } }),
    market("favorite", { outstanding: { YES: 12, NO: 70 },
      settlement: { status: "resolved", winner: "NO", settledAt: day(11) } }),
  ]);
  assert.deepEqual([...body.matchAll(/class="pill pill-(upset|fav)"/g)].map((match) => match[1]), ["upset", "fav"]);
  assert.match(body, /Paid out <b>42<\/b> credits to YES holders/);
  assert.match(body, /You won<\/span><b>\+8<\/b>/);
});

test("equal closing prices and choice rounding ties have no favorite badge", () => {
  const body = render([market("binary tie"), market("choice tie", {
    kind: "choice", choices: ["Alpha", "Beta", "Gamma"], outstanding: { Alpha: 0, Beta: 0, Gamma: 0 },
    settlement: { status: "resolved", winner: "Alpha" },
  })]);
  assert.doesNotMatch(body, /pill-(upset|fav)/);
});

test("a rounding point does not give one of two tied leaders the favorite badge", () => {
  const body = render([market("rounding tie", {
    kind: "choice", choices: ["Alpha", "Beta", "Gamma"], liquidity: 100_000,
    outstanding: { Alpha: 0, Beta: 2, Gamma: 2 }, settlement: { status: "resolved", winner: "Beta" },
  })]);
  assert.doesNotMatch(body, /pill-(upset|fav)/);
});

test("a lower-priced winner is an upset when the leaders are tied", () => {
  const body = render([market("tied leaders", {
    kind: "choice", choices: ["Alpha", "Beta", "Gamma"], outstanding: { Alpha: 101, Beta: 101, Gamma: 1 },
    settlement: { status: "resolved", winner: "Gamma" },
  })]);
  assert.match(body, /class="pill pill-upset"/);
});

test("voided markets show the refund and the viewer's outcome", () => {
  const body = render([market("voided", {
    settlement: { status: "voided" }, positions: { U02: { shares: { YES: 0, NO: 0 }, netCredits: 0 } },
  })]);
  assert.match(body, /class="void-stamp">VOID<\/span>/);
  assert.match(body, /All trades reversed/);
  assert.match(body, /Your trades were reversed/);
  assert.doesNotMatch(body, /pill-(upset|fav)/);
});

test("a malformed stored market cannot hide valid results", () => {
  const errors: string[] = [];
  const broken = market("broken");
  Object.defineProperty(broken, "question", { get() { throw new Error("Fixture render fault"); } });
  const body = render([broken, market("safe", { question: "<script> &" })], errors);
  assert.deepEqual(errors, ["broken"]);
  assert.match(body, /&lt;script&gt; &amp;/);
  assert.doesNotMatch(body, /<script>/);
  assert.match(body, /Some results couldn't be shown/);
  assert.match(render([]), /No results yet/);
});


test("a net loss is shown without attributing it to shares held at settlement", () => {
  const body = render([market("net loss", { outstanding: { YES: 1, NO: 0 },
    positions: { U02: { shares: { YES: 1, NO: 0 }, netCredits: -1 } } })]);
  assert.match(body, /You lost<\/span><b>1<\/b>/);
});

test("a card render fault is logged and leaves the other results visible", () => {
  const fault = new Error("Creator profile lookup failed");
  const profiles = new Map([["UBROKEN", { get name(): string { throw fault; }, image: null }]]);
  const errors: [string, unknown][] = [];
  const markets = { broken: market("broken", { creatorId: "UBROKEN" }), safe: market("safe") };
  const body = renderResults({ ...emptyState(), markets }, "U02", profiles, now, (id, error) => errors.push([id, error]));
  assert.deepEqual([errors, [...body.matchAll(/class="res-q">([^<]+)/g)].map((match) => match[1])],
    [[["broken", fault]], ["safe"]]);
});
