import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { document, html } from "../src/site-html.ts";
import { renderLobby } from "../src/site-lobby.ts";
import { emptyState, parseState } from "../src/state.ts";
import { STYLESHEET } from "../src/site-lobby-style.ts";
import { SNOW_TILE_HEIGHT_VH, THEME_STYLES, themeStyles } from "../src/site-theme-style.ts";
import { themes } from "../src/site-themes.ts";

const activeAt = async (date: string, override?: string) =>
  (await import("../src/site-themes.ts")).activeTheme(Date.parse(date), override)?.name;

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
  const { themes, defineThemes } = await import("../src/site-themes.ts");
  const [christmas] = themes;
  assert.throws(() => defineThemes([{ ...christmas, light: { "--bg": "#000000" } }]), /cannot override --bg/);
  assert.throws(() => defineThemes([{ ...christmas, dark: { "--yes-fill": "#000000" } }]), /cannot override --yes-fill/);
});

test("the document keeps its exact base output without a theme", () => {
  assert.equal(document("Example & sample", html`<main>Odds</main>`, "p-markets"), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Example &amp; sample</title><link rel="stylesheet" href="/site.css"></head>
<body class="p-markets"><main>Odds</main></body></html>`);
});

test("the active theme adds one decoration with a third layer only for snow", () => {
  for (const theme of themes) {
    const body = document("Markets", html`<main>Odds</main>`, "p-markets", theme);
    const snow = theme.decoration === "snow" || theme.decoration === "light-snow";
    const layer = snow ? '<span class="snow-layer"></span>' : "";
    const decoration = `<div class="theme-fx theme-fx-${theme.name}" aria-hidden="true">${layer}</div>`;
    assert.ok(body.includes(`<body class="p-markets" data-theme="${theme.name}">${decoration}<main>`), theme.name);
    assert.equal(body.match(/class="theme-fx /g)?.length, 1);
  }
});

const snowThemes = themes.filter(({ decoration }) => decoration === "snow" || decoration === "light-snow");

test("both snow themes emit three shadow layers with light and dark colors", () => {
  for (const { name } of snowThemes) {
    for (const layer of ["::before", "::after", ">.snow-layer"]) {
      assert.ok(THEME_STYLES.includes(`.theme-fx-${name}${layer}{\n  box-shadow:`), `${name}${layer}`);
    }
  }
  assert.match(THEME_STYLES, /color:#6f86a3/);
  assert.match(THEME_STYLES, /@media \(prefers-color-scheme:dark\)\{[^{}]*\{color:#fff\}/);
});

test("snow CSS is deterministic, asset-free, within budget and loops over one tile", () => {
  const css = themeStyles(snowThemes);
  assert.equal(themeStyles(snowThemes), css);
  assert.doesNotMatch(css, /url\(/i);
  assert.ok(Buffer.byteLength(css) < 64_000);
  assert.ok(gzipSync(css).length < 16_000);
  const endpoints = css.match(/from\{transform:translate3d\(0,(-?\d+)vh,0\)\}[^]*?to\{transform:translate3d\(0,(-?\d+)vh,0\)\}/);
  assert.ok(endpoints, "Expected zero sway at both ends of the snowfall loop");
  assert.equal(Number(endpoints[2]) - Number(endpoints[1]), SNOW_TILE_HEIGHT_VH);
});

test("reduced motion hides the theme effect and non-snow decoration CSS matches the base", () => {
  assert.ok(THEME_STYLES.includes("@media (prefers-reduced-motion:reduce){\n  .theme-fx{display:none}\n}"));
  const css = themeStyles(themes.filter((theme) => !snowThemes.includes(theme)));
  const decorationStart = css.indexOf("body[data-theme]");
  assert.ok(decorationStart >= 0);
  assert.equal(createHash("sha256").update(css.slice(decorationStart)).digest("hex"),
    "f038b093324af7db00c7e4ddf53d9c7879693e6ad50b858d3d48b761317e6c04");
});

test("theme CSS rejects unsafe values and names and omits unused decorations", async () => {
  const { defineThemes } = await import("../src/site-themes.ts");
  const [christmas] = themes;
  for (const value of ["#fff;--yes-fill:#000", "rgb(0,0,0)}body{color:red", "rgb(1,2)", "rgba(1,2,3,var(--alpha))", "#abcd"]) {
    assert.throws(() => defineThemes([{ ...christmas, light: { "--live": value } }]), /invalid color/i);
  }
  for (const name of ['winter"]', "off", "auto"]) {
    assert.throws(() => defineThemes([{ ...christmas, name }]), /invalid theme name/i);
  }
  assert.doesNotMatch(themeStyles([{ ...christmas, decoration: null }]), /theme-fx|theme-snowfall|theme-fireworks-burst|theme-hearts-rise/);
  assert.doesNotMatch(themeStyles([christmas]), /theme-fireworks-burst|theme-hearts-rise/);
});

test("Eastern daylight time, year wrap, and holiday priority use the same picker", async () => {
  const { themes, defineThemes, pickTheme } = await import("../src/site-themes.ts");
  const [christmas] = themes;
  const winter = { ...christmas, kind: "season" as const, name: "winter", end: { month: 2, day: 1 } };
  const summer = { ...winter, name: "summer", start: { month: 7, day: 1 }, end: { month: 8, day: 31 } };
  const definitions = defineThemes([winter, summer, christmas]);
  const pick = (date: string) => pickTheme(definitions, Date.parse(date))?.name;
  assert.deepEqual(["2026-07-01T03:59:59Z", "2026-07-01T04:00:00Z", "2026-12-04T12:00:00Z",
    "2027-01-01T12:00:00Z", "2027-02-02T05:00:00Z"].map(pick),
    [undefined, "summer", "christmas", "winter", undefined]);
});

test("the lobby escapes angle brackets and quotes in a theme banner", async () => {
  const { themes } = await import("../src/site-themes.ts");
  const body = renderLobby(emptyState(), "U123", new Map(), 0, "", undefined,
    { ...themes[0], banner: '<snow "here">' });
  assert.match(body, /<div class="theme-banner">&lt;snow &quot;here&quot;&gt;<\/div>/);
});

test("lobby odds backdrops use base closing-soon colors", () => {
  assert.match(STYLESHEET, /\.mkt\.is-soon\{[^}]*background:linear-gradient\(160deg,var\(--base-soon-tint\)/);
  assert.match(STYLESHEET, /\.feature\{display:block;[^}]*background:[^;]*color-mix\(in srgb,var\(--base-soon-fill\) 20%/);
  assert.match(STYLESHEET, /@keyframes lobby-closing-throb\{[\s\S]*?50%\{\s*box-shadow:inset 0 0 0 2px var\(--soon-line\),\s*inset 0 0 26px color-mix\(in srgb,var\(--base-soon-fill\) 18%,transparent\)/);
});

test("seasons cover their Eastern calendar windows and Christmas takes priority", async () => {
  const { themes, pickTheme } = await import("../src/site-themes.ts");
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
  const { themes, defineThemes, allowedThemeTokens } = await import("../src/site-themes.ts");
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
    const { allowedThemeTokens, defineThemes, pickTheme, themes } = await import("../src/site-themes.ts");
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
