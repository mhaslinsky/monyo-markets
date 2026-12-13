import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { emptyState } from "@monyo-markets/contract";
import { createShopRoute } from "@monyo-markets/site-server";

test("shop equips have their own limit, so trying items on never blocks a buy", async () => {
  const origin = "https://markets.example";
  const secret = "test".repeat(8);
  const viewer = { userId: "U123", session: "session" };
  const state = { ...emptyState(), featureFlags: { cosmetics: "everyone" as const } };
  const route = createShopRoute({ origin, secret, action: { secret, url: new URL("http://127.0.0.1/action") } },
    () => ({ value: state, fallback: false }), () => 1000, async () => Response.json({ kind: "ok" }));
  const send = async (fields: Record<string, string>) => (await route.submit({ method: "POST", origin, fetchSite: "same-origin",
    body: new Request(origin, { method: "POST", body: new URLSearchParams({ csrf: route.csrf(viewer.session), requestId: randomUUID(), ...fields }) }),
  }, viewer)).status;
  const equips = [];
  for (let attempt = 0; attempt < 20; attempt++) equips.push(await send({ kind: "equip", slot: "frame", itemId: "" }));
  assert.deepEqual(new Set(equips), new Set([200]));
  const buys = [];
  for (let attempt = 0; attempt < 9; attempt++) buys.push(await send({ kind: "shopBuy", itemId: "frame-neon", expectedPrice: "500" }));
  assert.deepEqual(buys, [...Array(8).fill(200), 429]);
});
