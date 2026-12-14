import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { GET as colorModeScript } from "../apps/site/app/color-mode.js/route.ts";

async function attributeFor(storage: { getItem(key: string): string | null }) {
  const attributes = new Map<string, string>();
  const documentElement = { setAttribute: (name: string, value: string) => attributes.set(name, value) };
  vm.runInNewContext(await colorModeScript().text(), { localStorage: storage, document: { documentElement } });
  return attributes.get("data-color-mode");
}

test("the stored choice sets the color mode before paint, and anything else follows the device", async () => {
  const stored = (value: string | null) => ({ getItem: (key: string) => key === "monyo-color-mode" ? value : null });
  assert.equal(await attributeFor(stored("light")), "light");
  assert.equal(await attributeFor(stored("dark")), "dark");
  for (const value of ["system", null, "purple", "Dark", ""]) assert.equal(await attributeFor(stored(value)), undefined, String(value));
  assert.equal(await attributeFor({ getItem: () => { throw new Error("blocked"); } }), undefined);
});
