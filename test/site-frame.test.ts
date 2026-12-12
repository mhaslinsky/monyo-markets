import assert from "node:assert/strict";
import test from "node:test";
import { resolvePlayer } from "@monyo-markets/contract";
import { newestShell } from "../apps/site/app/site-display.ts";
import { siteRoute } from "../apps/site/app/site-route.ts";

test("a stamped refusal clears the current wallet and cached page data cannot restore it", () => {
  const member = { stamp: { epoch: 50, sequence: 100 }, wallet: { balance: "1,200", player: resolvePlayer("U123", new Map(), true) } };
  const refusal = { stamp: { epoch: 51, sequence: 1 } };
  assert.equal(newestShell(member, refusal), refusal);
  assert.equal(newestShell(refusal, member), refusal);
  assert.equal(newestShell(refusal, { ...member, stamp: refusal.stamp }), refusal);
  const resumed = { ...member, stamp: { epoch: 51, sequence: 2 } };
  assert.equal(newestShell(refusal, resumed), resumed);
  assert.equal(newestShell(resumed, refusal), resumed);
});

test("the Me tab matches the viewer after one decode", () => {
  for (const path of ["/me", "/players/U123", "/players/%55123"]) assert.equal(siteRoute(path, "U123").tab, "me");
  for (const path of [null, "/players/%2555123", "/players/%FF", "/players/U789", "/missing"]) {
    assert.equal(siteRoute(path, "U123").tab, undefined);
  }
});

test("the admin tab uses the site theme", () => {
  const route = siteRoute("/admin", "UADMIN");
  assert.equal(route.tab, "admin");
  assert.ok(route.page.split(" ").includes("p-markets"));
});

test("the Shop tab matches the shop route", () => {
  for (const path of ["/shop", "/shop/"]) assert.equal(siteRoute(path).tab, "shop");
  assert.equal(siteRoute("/me/shop").tab, undefined);
});
