import assert from "node:assert/strict";
import test from "node:test";
import { LEADERBOARD_MOTION_STYLES } from "../src/site-leaderboard-motion-style.ts";
import { renderLeaderboard } from "../src/site-leaderboard.ts";
import { STYLESHEET } from "../src/site-lobby-style.ts";
import { parseProfiles } from "../src/site-profiles.ts";
import { emptyState, parseState } from "@monyo-markets/contract";
import type { Market, State } from "@monyo-markets/contract";

const now = Date.parse("2026-12-03T18:00:00Z");
const player = (balance: number, bankruptcyCount = 0) =>
  ({ balance, bankruptcyCount, allowancePeriodStart: 0, bankruptcyMonth: null });
const market: Market = {
  id: "fixture", question: "Fixture?", creatorId: "U01", excludedIds: [], criteria: "Criteria",
  jobDeclaration: "not-about-a-job", createdAt: "2026-12-01T18:00:00.000Z", closeAt: "2026-12-05T18:00:00.000Z",
  earlyClosed: false, settlement: null, liquidity: 100, outstanding: { YES: 100, NO: 100 },
  positions: { U01: { shares: { YES: 100, NO: 100 }, netCredits: 0 } },
};
const render = (state: State, profiles = parseProfiles({})) => renderLeaderboard(state, "U01", profiles, now, () => {});

test("podium and remaining rows rank by equity", () => {
  const body = render({ ...emptyState(), markets: { fixture: market }, players: {
    U05: player(60), U03: player(100), U04: player(70), U02: player(98), U01: player(45),
  } });
  assert.deepEqual([...body.matchAll(/class="(?:pod|lrow)-name"><(?:span|a[^>]*)>(U\d+)</g)].map((match) => match[1]),
    ["U01", "U03", "U02", "U04", "U05"]);
  assert.match(body, /U01.*\n\s*<span class="pod-eq">145/);
});

test("Court flags balances below 50 and tallies resets", () => {
  const body = render({ ...emptyState(), markets: { fixture: market }, players: {
    U01: player(45), U02: player(50, 2), U03: player(49, 1),
  } }, parseProfiles({ U01: { name: "A & B" } }));
  assert.match(body, /<b>3<\/b> resets/);
  assert.match(body, /<b>A &amp; B<\/b> <span class="pill lb-bust-flag">Under 50<\/span>/);
  assert.match(body, /<b>U03<\/b> <span class="pill lb-bust-flag">Under 50<\/span>/);
  assert.doesNotMatch(body, /<b>U02<\/b> <span class="pill lb-bust-flag">Under 50/);
  assert.match(body, /×2<em>Repeat offender<\/em>/);
});

test("a stored balance whose equity overflows leaves the other ranks visible", () => {
  const state = parseState(Buffer.from(JSON.stringify({ ...emptyState(), markets: { fixture: market }, players: {
    U01: player(Number.MAX_SAFE_INTEGER), U02: player(100),
  } })));
  const body = render(state);
  assert.match(body, /1 player couldn't be ranked/);
  assert.match(body, /class="pod-name"><(?:span|a[^>]*)>U02</);
});

test("empty standings and Court have explicit empty states", () => {
  const body = render(emptyState());
  assert.match(body, /No players yet/);
  assert.match(body, /<b>0<\/b> resets/);
});

test("equal top equity shows a tie and keeps user ID order", () => {
  const body = render({ ...emptyState(), players: { U02: player(100), U01: player(100) } });
  assert.match(body, /class="pod pod-1(?: [^"]*)?"(?:(?!<\/div>)[^])*class="pod-name"><(?:span|a[^>]*)>U01<(?:(?!<\/div>)[^])*class="pod-sub">Tied</);
});

test("rows show the viewer's cash and keep other cash private", () => {
  const fixture = { ...market, positions: { U01: market.positions.U01, U02: market.positions.U01 } };
  const body = render({ ...emptyState(), markets: { fixture }, players: {
    U03: player(300), U04: player(250), U05: player(200), U01: player(37), U02: player(43),
  } });
  assert.deepEqual([...body.matchAll(/class="lrow-bal">[^]*?<\/svg>([\d,]+)/g)].map((match) => match[1]), ["37"]);
});

test("equal equity below the podium shows Tied for both row types", () => {
  const body = render({ ...emptyState(), players: {
    U03: player(300), U04: player(250), U00: player(100), U01: player(100), U05: player(100),
  } });
  assert.deepEqual([...body.matchAll(/class="lrow-eq">100<\/b>\s*<small>([^<]+)/g)].map((match) => match[1]),
    ["Tied", "Tied"]);
});

test("Court gavel is hidden from assistive technology and cannot receive focus", () => {
  assert.match(render(emptyState()), /id="court-h"[^>]*><svg(?=[^>]* aria-hidden="true")(?=[^>]* focusable="false")[^>]*>/);
});

test("only the viewer's podium entry gets the glow class", () => {
  const body = render({ ...emptyState(), players: { U02: player(300), U01: player(200), U03: player(100) } });
  assert.deepEqual([...body.matchAll(/class="pod (pod-[1-3]) is-me"/g)].map((match) => match[1]), ["pod-2"]);
});

test("reduced motion turns off every leaderboard animation", () => {
  assert.ok(STYLESHEET.includes(LEADERBOARD_MOTION_STYLES), "leaderboard styles must be loaded");
  const motion = LEADERBOARD_MOTION_STYLES.replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors = [...motion.matchAll(/^([^{}]+)\{[^{}]*animation:\s*lb-/gm)].map((match) => match[1].trim());
  assert.ok(selectors.length > 0, "leaderboard animations must be loaded");
  const reduced = [...motion.matchAll(/@media \(prefers-reduced-motion: ?reduce\)\s*\{([^{}]+)\{\s*animation:\s*none\s*;?\s*\}\s*\}/g)];
  assert.equal(reduced.length, 1, "expected one unconditional leaderboard reduced-motion block");
  const disabled = reduced[0][1].split(",").map((selector) => selector.trim());
  assert.deepEqual(new Set(disabled), new Set(selectors));
});
