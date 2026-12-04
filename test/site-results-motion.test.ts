import assert from "node:assert/strict";
import test from "node:test";
import { STYLESHEET } from "../src/site-lobby-style.ts";

test("reduced motion disables every results animation, including the existing fall", async () => {
  const { RESULTS_MOTION_STYLES } = await import("../src/site-results-motion-style.ts");
  assert.ok(STYLESHEET.includes(RESULTS_MOTION_STYLES), "Results motion stylesheet is missing");
  const css = RESULTS_MOTION_STYLES.replace(/\/\*[\s\S]*?\*\//g, " ");
  const [motion, reduced] = css.split(/^[ \t]*@media \(prefers-reduced-motion: ?reduce\)[ \t]*\{/m);
  assert.ok(reduced, "Expected a media block guarded only by prefers-reduced-motion: reduce");
  const [disabledSelectors, reset] = reduced.trim().split("{");
  assert.equal(reset.split("}")[0].trim(), "animation:none");
  const animations = motion.split("}").flatMap((rule: string) => {
    const [selector, declarations] = rule.trim().split("{");
    const animation = declarations?.trim().split(";").find((property) => property.startsWith("animation:"));
    return animation ? [{ selector, animation }] : [];
  });
  assert.equal(animations.length, 3);
  for (const { selector, animation } of animations) {
    assert.ok(disabledSelectors.split(",").map((value: string) => value.trim()).includes(selector), animation);
  }
});
