import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { siteCookies } from "@monyo-markets/site-server";
import { createSiteHandler, siteConfig } from "../src/site.ts";
import { renderProfile } from "../src/site-profiles-page.ts";
import { emptyState, parseState } from "@monyo-markets/contract";
import type { Market } from "@monyo-markets/contract";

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
  assert.match(page, /<dt>Stored balance<\/dt><dd><svg[^]*?<\/svg>962<\/dd>/);
});

test("someone else's page shows the equity gap and hides their open positions", () => {
  const page = renderProfile(fixture(), "U01", "U02", new Map(), now);
  assert.match(page, /behind you/);
  assert.match(page, /First settlement/);
  assert.match(page, /Open question/);
  assert.doesNotMatch(page, /Open positions|Bust line|If YES wins|Net if won/);
  assert.doesNotMatch(page, /Stored balance|962/);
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


test("own open position adds its payout to the stored cash flow", () => {
  const page = renderProfile(fixture(), "U02", "U02", new Map(), now);
  assert.match(page, /<dt>Net if won<\/dt><dd class="pf-pos">\+34<\/dd>/);
});

test("settled history keeps the position on its own record when IDs collide", () => {
  const state = fixture();
  state.markets.open.id = state.markets.won.id;
  state.markets.open.positions.U02.shares.YES = 71;
  const page = renderProfile(state, "U01", "U02", new Map(), now);
  assert.match(page, /\+25 settled/);
  assert.doesNotMatch(page, /71 YES/);
});

test("profile routes use the validated snapshots and channel gate", async (context) => {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-profile-"));
  context.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const config = siteConfig({ SITE_ORIGIN: "https://fixture.example", SLACK_CLIENT_ID: "client",
    SLACK_CLIENT_SECRET: "secret", SLACK_WORKSPACE_URL: "https://fixture.slack.com/", SLACK_TEAM_ID: "T123",
    MARKET_CHANNEL_ID: "C123", SESSION_SECRET: "fixture".repeat(8), DATA_DIR: dataDir, PORT: "8080" });
  writeFileSync(join(dataDir, "state.json"), JSON.stringify(fixture()));
  writeFileSync(join(dataDir, "directory.json"), JSON.stringify({
    version: 1, updatedAt: date(0), channel: "C123", memberIds: ["U01", "U02", " "],
  }));
  const handle = createSiteHandler(config, { now: () => now, log: () => {},
    fetchToken: () => { throw new Error("Unexpected Slack call"); } });
  for (const [path, method, viewer, expected, open] of [
    ["/me", "GET", "U02", 200, true], ["/players/U02", "GET", "U01", 200, false],
    ["/players/U99", "GET", "U02", 404], ["/players/%20", "GET", "U02", 404],
    ["/players/%FF", "GET", "U02", 400], ["/me", "POST", "U02", 405], ["/me", "GET", "U99", 403],
  ] as const) await context.test(`${method} ${path} as ${viewer} returns ${expected}`, async () => {
    const cookie = siteCookies(config.secret, () => now).session(viewer).split(";")[0];
    const response = await handle({ url: path, method, headers: { host: config.host, cookie } });
    assert.equal(response.status, expected);
    if (open !== undefined) assert.equal(response.body.includes("Net if won"), open);
  });
});
