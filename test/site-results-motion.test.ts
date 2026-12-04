import assert from "node:assert/strict";
import test from "node:test";
import { STYLESHEET } from "../src/site-lobby-style.ts";

test("reduced motion disables every results animation, including the existing fall", async () => {
  assert.ok(STYLESHEET.includes("results-stamp-slam"), "Results motion stylesheet is missing");
  const { RESULTS_MOTION_STYLES } = await import("../src/site-results-motion-style.ts");
  assert.ok(STYLESHEET.includes(RESULTS_MOTION_STYLES));
  const [motion, reduced] = RESULTS_MOTION_STYLES.split("@media (prefers-reduced-motion:reduce){");
  assert.ok(reduced, "Reduced motion rules are missing");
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
