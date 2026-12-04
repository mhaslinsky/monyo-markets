import assert from "node:assert/strict";
import test from "node:test";

test("reduced motion disables every lobby motion animation", async () => {
  const { LOBBY_MOTION_STYLES } = await import("../src/site-lobby-motion-style.ts");
  const mediaStart = LOBBY_MOTION_STYLES.indexOf("@media (prefers-reduced-motion:reduce)");
  assert.ok(mediaStart >= 0);
  const rules = /([^{}]+)\{([^{}]*)\}/g;
  const disabled = new Set(
    [...LOBBY_MOTION_STYLES.slice(mediaStart).matchAll(rules)]
      .filter(([, , declarations]) => /(?:^|;)\s*animation\s*:\s*none\s*(?:;|$)/.test(declarations))
      .flatMap(([, selectors]) => selectors.split(",").map((selector) => selector.trim())),
  );
  const animated = [...LOBBY_MOTION_STYLES.slice(0, mediaStart).matchAll(rules)]
    .filter(([, , declarations]) => /(?:^|;)\s*animation\s*:/.test(declarations));
  assert.ok(animated.length > 0);
  for (const [, selectors] of animated) {
    for (const selector of selectors.split(",")) assert.ok(disabled.has(selector.trim()), selector);
  }
});
