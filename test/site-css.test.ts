import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { STYLESHEET } from "../src/site-lobby-style.ts";

test("committed Next stylesheet matches the legacy stylesheet byte for byte", () => {
  const stylesheet = readFileSync(new URL("../apps/site/public/site.css", import.meta.url));
  assert.ok(stylesheet.equals(Buffer.from(STYLESHEET)), "Run npm run generate:site-css");
});
