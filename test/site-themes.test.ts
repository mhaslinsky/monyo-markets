import assert from "node:assert/strict";
import test from "node:test";
import { document, html } from "../src/site-html.ts";
import { THEME_STYLES } from "../src/site-theme-style.ts";

const activeAt = async (date: string, override?: string) =>
  (await import("../src/site-themes.ts")).activeTheme(Date.parse(date), override)?.name;

test("Christmas covers December 1 through 26 in Eastern time", async () => {
  assert.equal(await activeAt("2026-12-01T04:59:59Z"), undefined);
  assert.equal(await activeAt("2026-12-01T05:00:00Z"), "christmas");
  assert.equal(await activeAt("2026-12-04T17:00:00Z"), "christmas");
  assert.equal(await activeAt("2026-12-27T04:59:59Z"), "christmas");
  assert.equal(await activeAt("2026-12-27T05:00:00Z"), undefined);
});

test("a known override wins and an unknown override leaves the calendar in charge", async () => {
  assert.equal(await activeAt("2026-07-04T17:00:00Z", "christmas"), "christmas");
  assert.equal(await activeAt("2026-12-04T17:00:00Z", "missing"), "christmas");
  assert.equal(await activeAt("invalid", "missing"), undefined);
});

test("theme definitions put holidays first and reject non-accent tokens in either scheme", async () => {
  const { themes, defineThemes } = await import("../src/site-themes.ts");
  const [christmas] = themes;
  const winter = { ...christmas, name: "winter", kind: "season" as const };
  assert.deepEqual(defineThemes([winter, christmas]), [christmas, winter]);
  assert.throws(() => defineThemes([{ ...christmas, light: { "--bg": "red" } }]), /--bg/);
  assert.throws(() => defineThemes([{ ...christmas, dark: { "--yes-fill": "red" } }]), /--yes-fill/);
});

test("the document keeps its exact base output without a theme", () => {
  assert.equal(document("Example & sample", html`<main>Odds</main>`, "p-markets"), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Example &amp; sample</title><link rel="stylesheet" href="/site.css"></head>
<body class="p-markets"><main>Odds</main></body></html>`);
});

test("the active theme adds one decorative first child", () => {
  const body = document("Markets", html`<main>Odds</main>`, "p-markets",
    { name: "christmas" });
  assert.match(body, /<body class="p-markets" data-theme="christmas"><div class="theme-fx theme-fx-christmas" aria-hidden="true"><\/div><main>/);
  assert.equal(body.match(/class="theme-fx /g)?.length, 1);
});

test("Christmas snow uses different gradients in light and dark schemes", () => {
  const dark = THEME_STYLES.match(/\.theme-fx-christmas\{\s*background-image:([^;]+);/)?.[1];
  const light = THEME_STYLES.match(/@media \(prefers-color-scheme:light\)\{\s*\.theme-fx-christmas\{\s*background-image:([^;]+);/)?.[1];
  assert.ok(dark && light, "both color schemes define snow gradients");
  assert.notEqual(light.trim(), dark.trim());
});
