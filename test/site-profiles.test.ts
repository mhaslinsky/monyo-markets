import assert from "node:assert/strict";
import test from "node:test";
import { renderProfile } from "../src/site-profiles-page.ts";
import { emptyState, parseState } from "../src/state.ts";
import type { Market } from "../src/state.ts";

const now = Date.parse("2026-12-03T18:00:00Z");
const date = (days: number) => new Date(now + days * 86_400_000).toISOString();

function market(question: string, overrides: Partial<Market> = {}): Market {
  return {
    id: question, question, criteria: question, creatorId: "U01", excludedIds: [],
    jobDeclaration: "not-about-a-job", createdAt: date(-10), closeAt: date(2),
    earlyClosed: false, settlement: null, liquidity: 100, outstanding: { YES: 75, NO: 10 },
    positions: { U02: { shares: { YES: 75, NO: 0 }, netCredits: -41 } },
    ...overrides,
  };
}

function fixture() {
  const player = { balance: 962, allowancePeriodStart: 0, bankruptcyCount: 0, bankruptcyMonth: null };
  return {
    ...emptyState(), players: { U01: { ...player, balance: 1200 }, U02: player },
    markets: {
      won: market("First settlement", { settlement: { status: "resolved", winner: "YES", settledAt: date(-1) },
        positions: { U02: { shares: { YES: 75, NO: 0 }, netCredits: 34 } } }),
      lost: market("Second settlement", { settlement: { status: "resolved", winner: "YES" },
        positions: { U02: { shares: { YES: 10, NO: 10 }, netCredits: -9 } } }),
      voided: market("Third settlement", { settlement: { status: "voided", settledAt: date(-4) },
        positions: { U02: { shares: { YES: 0, NO: 0 }, netCredits: 0 } } }),
      open: market("Open question"),
    },
  };
}

test("settled net adds stored settlement results and excludes open spend", () => {
  const page = renderProfile(fixture(), "U02", "U02", new Map(), now);
  assert.match(page, /\+25 settled/);
  assert.match(page, /1W · 1L · 1 void/);
  assert.match(page, /Open positions/);
  assert.match(page, /75 YES/);
  assert.match(page, /Bust line 50/);
});

test("someone else's page shows the equity gap and hides their open positions", () => {
  const page = renderProfile(fixture(), "U01", "U02", new Map(), now);
  assert.match(page, /behind you/);
  assert.match(page, /First settlement/);
  assert.match(page, /Open question/);
  assert.doesNotMatch(page, /Open positions|Bust line|Pays if YES wins|Net if won/);
});

test("stored values that overflow equity leaves the profile and history available", () => {
  const state = fixture();
  state.players.U02.balance = Number.MAX_SAFE_INTEGER;
  state.markets.open.positions.U02.shares.NO = 1;
  let errors = 0;
  const page = renderProfile(parseState(Buffer.from(JSON.stringify(state))), "U02", "U02", new Map(), now, () => errors++);
  assert.ok(errors > 0);
  assert.match(page, /First settlement/);
  assert.match(page, /\+25 settled/);
  assert.match(page, /<dt>Equity<\/dt><dd>Unavailable<\/dd>/);
});
