import assert from "node:assert/strict";
import test from "node:test";

test("reduced motion disables every lobby motion animation", async () => {
  const { LOBBY_MOTION_STYLES } = await import("../src/site-lobby-motion-style.ts");
  const css = LOBBY_MOTION_STYLES.replace(/\/\*[\s\S]*?\*\//g, "");
  const reduced = css.match(/^@media \(prefers-reduced-motion: ?reduce\)\s*\{((?:[^{}]+\{[^{}]*\}\s*)+)\}\s*$/m);
  assert.ok(reduced, "Expected an unconditional reduced-motion media block");
  const rules = /([^{}]+)\{([^{}]*)\}/g;
  const disabled = new Set(
    [...reduced[1].matchAll(rules)]
      .filter(([, , declarations]) => /(?:^|;)\s*animation\s*:\s*none\s*(?:;|$)/.test(declarations))
      .flatMap(([, selectors]) => selectors.split(",").map((selector) => selector.trim())),
  );
  const animated = [...css.replace(reduced[0], "").matchAll(rules)]
    .filter(([, , declarations]) => /(?:^|;)\s*animation\s*:/.test(declarations));
  assert.ok(animated.length > 0);
  for (const [, selectors] of animated) {
    for (const selector of selectors.split(",")) assert.ok(disabled.has(selector.trim()), selector);
  }
});
