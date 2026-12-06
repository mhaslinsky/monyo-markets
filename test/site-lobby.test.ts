import assert from "node:assert/strict";
import test from "node:test";
import { emptyState, lobbyMarkets, mostActiveMarket, remainingParts } from "@monyo-markets/contract";
import type { Market, TradeRecord } from "@monyo-markets/contract";
import { tickerContents } from "@monyo-markets/contract/lobby-display";
import { parseDirectory } from "@monyo-markets/site-server";

const now = Date.parse("2026-12-03T18:00:00Z");
const hours = (value: number) => new Date(now + value * 3_600_000).toISOString();

function market(id: string, closeAt = hours(72)): Market {
  return {
    id, question: id, creatorId: "U01", excludedIds: [], criteria: "Criteria",
    jobDeclaration: "not-about-a-job", createdAt: hours(-96), closeAt,
    earlyClosed: false, settlement: null, liquidity: 100, outstanding: { YES: 0, NO: 0 }, positions: {},
  };
}

test("ticker fills both halves and exposes each question once", () => {
  const shortQuestions = Array.from({ length: 10 }, (_, index) => `Win ${index}?`);
  for (const questions of [shortQuestions.slice(0, 1), shortQuestions]) {
    const markets = Object.fromEntries(questions.map(question => [question, market(question)]));
    const { items, repeatCount } = tickerContents(lobbyMarkets({ ...emptyState(), markets }, now));
    assert.deepEqual(items.map(item => item.question), questions);
    const setWidth = items.reduce((width, item) => width + 58 + 6 * (item.question.length + "YES 50%NO 50%".length), 0);
    assert.ok(setWidth * (repeatCount + 1) >= 2800, "each half fills the ticker");
    assert.ok(setWidth * repeatCount < 2800, "repeat only enough to fill each half");
  }
});

test("Most action ignores closed markets and breaks ties by latest trade", () => {
  const markets = { open: market("open"), later: market("later"), closed: market("closed", hours(0)) };
  const entries = lobbyMarkets({ ...emptyState(), markets }, now);
  const trades = [-1, -2, -3].map((offset): TradeRecord => ({
    marketId: "closed", at: hours(offset), userId: "U02", trade: "buy", side: "YES",
    shares: 1, credits: 1, prices: { YES: 5000, NO: 5000 },
  }));
  assert.equal(mostActiveMarket(entries, trades, now), undefined);
  const openTrade = { ...trades[0], marketId: "open", at: hours(-3) };
  assert.equal(mostActiveMarket(entries, [...trades, openTrade], now), "open");
  const laterTrade = { ...openTrade, marketId: "later", at: hours(-1) };
  assert.equal(mostActiveMarket(entries, [openTrade, laterTrade], now), "later");
});

test("missing and malformed profiles preserve channel membership", () => {
  for (const profiles of [undefined, [], { U01: { name: 42, image: null } }]) {
    const directory = parseDirectory(Buffer.from(JSON.stringify({
      version: 1, channel: "C01", updatedAt: hours(0), memberIds: ["U01"], profiles,
    })));
    assert.ok(directory.members.has("U01"));
    assert.equal(directory.profiles.size, 0);
  }
});

test("names survive missing or rejected images", () => {
  const directory = parseDirectory(Buffer.from(JSON.stringify({
    version: 1, channel: "C01", updatedAt: hours(0), memberIds: ["U01"],
    profiles: { U01: { name: "Sam", image: "http://example.com/photo" }, U02: { name: "Jamie" } },
  })));
  assert.deepEqual([...directory.profiles.values()], [{ name: "Sam", image: null }, { name: "Jamie", image: null }]);
});

test("remaining time splits into four units and clamps at zero", () => {
  assert.deepEqual([remainingParts(90_123_999), remainingParts(0), remainingParts(-1000)], [
    { days: 1, hours: 1, minutes: 2, seconds: 3 },
    ...Array.from({ length: 2 }, () => ({ days: 0, hours: 0, minutes: 0, seconds: 0 })),
  ]);
});
