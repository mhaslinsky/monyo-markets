import assert from "node:assert/strict";
import test from "node:test";
import { emptyState, parseState } from "@monyo-markets/contract";
import { themes } from "@monyo-markets/contract";

const activeAt = async (date: string, override?: string) =>
  (await import("@monyo-markets/contract")).activeTheme(Date.parse(date), override)?.name;

test("old state and invalid theme settings load as calendar mode", (context) => {
  const warn = context.mock.method(console, "warn", () => {});
  for (const state of [emptyState(), { ...emptyState(), themeOverride: "missing" }]) {
    assert.deepEqual(parseState(Buffer.from(JSON.stringify(state))), emptyState());
  }
  assert.equal(warn.mock.callCount(), 1);
});

test("Christmas covers December 1 through 26 in Eastern time", async () => {
  assert.equal(await activeAt("2026-12-01T04:59:59Z"), "fall");
  assert.equal(await activeAt("2026-12-01T05:00:00Z"), "christmas");
  assert.equal(await activeAt("2026-12-27T04:59:59Z"), "christmas");
  assert.equal(await activeAt("2026-12-27T05:00:00Z"), "new-year");
});

test("a known override wins and an unknown override leaves the calendar in charge", async () => {
  assert.equal(await activeAt("2026-07-04T17:00:00Z", "christmas"), "christmas");
  assert.equal(await activeAt("2026-12-04T17:00:00Z", "missing"), "christmas");
  assert.equal(await activeAt("invalid", "missing"), undefined);
});

test("theme definitions reject non-accent tokens in either scheme", async () => {
  const { themes, defineThemes } = await import("@monyo-markets/contract");
  const [christmas] = themes;
  assert.throws(() => defineThemes([{ ...christmas, light: { "--bg": "#000000" } }]), /cannot override --bg/);
  assert.throws(() => defineThemes([{ ...christmas, dark: { "--yes-fill": "#000000" } }]), /cannot override --yes-fill/);
});

test("theme definitions reject unsafe colors and names", async () => {
  const { defineThemes } = await import("@monyo-markets/contract");
  const [christmas] = themes;
  for (const value of ["#fff;--yes-fill:#000", "rgb(0,0,0)}body{color:red", "rgb(1,2)", "rgba(1,2,3,var(--alpha))", "#abcd"]) {
    assert.throws(() => defineThemes([{ ...christmas, light: { "--live": value } }]), /invalid color/i);
  }
  for (const name of ['winter"]', "off", "auto"]) {
    assert.throws(() => defineThemes([{ ...christmas, name }]), /invalid theme name/i);
  }
});

test("Eastern daylight time, year wrap, and holiday priority use the same picker", async () => {
  const { themes, defineThemes, pickTheme } = await import("@monyo-markets/contract");
  const [christmas] = themes;
  const winter = { ...christmas, kind: "season" as const, name: "winter", end: { month: 2, day: 1 } };
  const summer = { ...winter, name: "summer", start: { month: 7, day: 1 }, end: { month: 8, day: 31 } };
  const definitions = defineThemes([winter, summer, christmas]);
  const pick = (date: string) => pickTheme(definitions, Date.parse(date))?.name;
  assert.deepEqual(["2026-07-01T03:59:59Z", "2026-07-01T04:00:00Z", "2026-12-04T12:00:00Z",
    "2027-01-01T12:00:00Z", "2027-02-02T05:00:00Z"].map(pick),
    [undefined, "summer", "christmas", "winter", undefined]);
});

test("seasons cover their Eastern calendar windows and Christmas takes priority", async () => {
  const { themes, pickTheme } = await import("@monyo-markets/contract");
  const seasons = themes.filter(({ kind }) => kind === "season");
  assert.equal(pickTheme(seasons, Date.parse("2026-12-20T17:00:00Z"))?.name, "fall");
  assert.equal(pickTheme(seasons, Date.parse("2026-12-21T17:00:00Z"))?.name, "winter");
  const dates = {
    winter: ["2027-01-05", "2027-03-19"],
    spring: ["2027-03-20", "2027-05-01", "2027-06-20"],
    summer: ["2027-06-21", "2027-08-01", "2027-09-21"],
    fall: ["2027-09-22", "2027-10-01", "2027-11-30"],
    christmas: Array.from({ length: 26 }, (_, index) => `2027-12-${String(index + 1).padStart(2, "0")}`),
  };
  for (const [name, days] of Object.entries(dates)) {
    for (const day of days) assert.equal(await activeAt(`${day}T17:00:00Z`), name, day);
  }
});

test("all four season definitions use only valid accent tokens", async () => {
  const { themes, defineThemes, allowedThemeTokens } = await import("@monyo-markets/contract");
  const seasons = themes.filter(({ kind }) => kind === "season");
  assert.deepEqual(seasons.map(({ name }) => name).sort(), ["fall", "spring", "summer", "winter"]);
  assert.deepEqual(defineThemes(seasons), seasons);
  const allowed = new Set<string>(allowedThemeTokens);
  for (const { light, dark } of seasons) {
    for (const scheme of [light, dark]) {
      assert.ok(Object.keys(scheme).length > 0);
      assert.ok(Object.keys(scheme).every((token) => allowed.has(token)));
    }
  }
});

for (const { name, dates, expected } of [
  {
    name: "new-year",
    dates: ["2026-12-27T04:59:59Z", "2026-12-27T05:00:00Z", "2026-12-31T17:00:00Z",
      "2027-01-03T04:59:59Z", "2027-01-03T05:00:00Z"],
    expected: ["christmas", "new-year", "new-year", "new-year", "winter"],
  },
  {
    name: "valentines",
    dates: ["2027-02-07T04:59:59Z", "2027-02-07T05:00:00Z", "2027-02-15T04:59:59Z", "2027-02-15T05:00:00Z"],
    expected: ["winter", "valentines", "valentines", "winter"],
  },
]) {
  test(`${name} uses valid accent colors and takes priority over winter on its Eastern dates`, async () => {
    const { allowedThemeTokens, defineThemes, pickTheme, themes } = await import("@monyo-markets/contract");
    const holiday = themes.find((theme) => theme.name === name);
    assert.ok(holiday, `Missing ${name} theme`);
    assert.deepEqual(defineThemes([holiday]), [holiday]);
    for (const palette of [holiday.light, holiday.dark]) {
      const tokens = Object.keys(palette);
      assert.ok(tokens.length > 0);
      assert.ok(tokens.every((token) => allowedThemeTokens.some((allowed) => token === allowed)));
    }
    assert.deepEqual(dates.map((date) => pickTheme(themes, Date.parse(date))?.name), expected);
  });
}

test("malformed promos are dropped with a warning", (context) => {
  const warn = context.mock.method(console, "warn", () => {});
  const slide = { kicker: "News", headline: "Update", line: "New markets." };
  for (const promos of [null, [{}], Array(6).fill(slide), [{ ...slide, headline: "x".repeat(41) }]]) {
    const state = parseState(Buffer.from(JSON.stringify({ ...emptyState(), promos })));
    assert.equal(state.promos, undefined);
  }
  assert.equal(warn.mock.callCount(), 4);
});
