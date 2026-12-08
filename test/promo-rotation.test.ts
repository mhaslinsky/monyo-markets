import assert from "node:assert/strict";
import { test } from "node:test";

test("promos advance at 30 seconds and restart after hover or focus", async (context) => {
  const { startPromoRotation } = await import("../apps/site/app/(site)/promo-rotation.ts");
  context.mock.timers.enable({ apis: ["setInterval"] });
  let advances = 0;
  const rotation = startPromoRotation(() => advances++);
  context.mock.timers.tick(29_999);
  assert.equal(advances, 0);
  context.mock.timers.tick(1);
  assert.equal(advances, 1);
  rotation.pause("hover");
  rotation.pause("focus");
  rotation.resume("hover");
  context.mock.timers.tick(60_000);
  assert.equal(advances, 1);
  rotation.resume("focus");
  context.mock.timers.tick(30_000);
  assert.equal(advances, 2);
  rotation.dispose();
});

test("reduced motion pauses initially and reacts to preference changes", async context => {
  const { startPromoRotation } = await import("../apps/site/app/(site)/promo-rotation.ts");
  context.mock.timers.enable({ apis: ["setInterval"] });
  const motion = Object.assign(new EventTarget(), { matches: true });
  let advances = 0;
  const rotation = startPromoRotation(() => advances++, motion);
  context.mock.timers.tick(60_000);
  assert.equal(advances, 0);
  motion.matches = false;
  motion.dispatchEvent(new Event("change"));
  context.mock.timers.tick(30_000);
  assert.equal(advances, 1);
  motion.matches = true;
  motion.dispatchEvent(new Event("change"));
  context.mock.timers.tick(30_000);
  assert.equal(advances, 1);
  rotation.dispose();
});

test("manual pause persists after hover and focus end until Play", async context => {
  const { startPromoRotation } = await import("../apps/site/app/(site)/promo-rotation.ts");
  context.mock.timers.enable({ apis: ["setInterval"] });
  let advances = 0;
  const rotation = startPromoRotation(() => advances++);
  rotation.setManualPause(true);
  rotation.pause("hover");
  rotation.pause("focus");
  rotation.resume("hover");
  rotation.resume("focus");
  context.mock.timers.tick(60_000);
  assert.equal(advances, 0);
  rotation.setManualPause(false);
  context.mock.timers.tick(30_000);
  assert.equal(advances, 1);
  rotation.dispose();
});
