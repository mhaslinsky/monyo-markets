import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import postcss from "postcss";
import { GET as colorModeRoute } from "../apps/site/app/color-mode.js/route.ts";
import { colorModeVersion } from "../apps/site/app/color-mode-script.ts";

async function attributeFor(storage: { getItem(key: string): string | null }) {
  const attributes = new Map<string, string>();
  const documentElement = { setAttribute: (name: string, value: string) => attributes.set(name, value) };
  const script = await colorModeRoute(new Request(`https://fixture.example/color-mode.js?v=${colorModeVersion}`)).text();
  vm.runInNewContext(script, { localStorage: storage, document: { documentElement } });
  return attributes.get("data-color-mode");
}

test("the stored choice sets the color mode before paint, and anything else follows the device", async () => {
  const stored = (value: string | null) => ({ getItem: (key: string) => key === "monyo-color-mode" ? value : null });
  assert.equal(await attributeFor(stored("light")), "light");
  assert.equal(await attributeFor(stored("dark")), "dark");
  for (const value of ["system", null, "purple", "Dark", ""]) assert.equal(await attributeFor(stored(value)), undefined, String(value));
  assert.equal(await attributeFor({ getItem: () => { throw new Error("blocked"); } }), undefined);
});

test("only the current script version is cached long", () => {
  const cacheFor = (query: string) => colorModeRoute(new Request(`https://fixture.example/color-mode.js${query}`)).headers.get("cache-control");
  assert.equal(cacheFor(`?v=${colorModeVersion}`), "public, max-age=31536000, immutable");
  for (const query of ["", "?v=stale"]) assert.equal(cacheFor(query), "private, no-store", query);
});

test("the plain sign-in stylesheet follows the saved color mode", () => {
  const schemes = new Map<string, string>();
  postcss.parse(readFileSync(new URL("../apps/site/public/plain.css", import.meta.url), "utf8"))
    .walkDecls("color-scheme", declaration => { schemes.set((declaration.parent as postcss.Rule).selector, declaration.value); });
  assert.deepEqual(Object.fromEntries(schemes), {
    ":root": "light dark", ':root[data-color-mode="light"]': "light", ':root[data-color-mode="dark"]': "dark",
  });
});
