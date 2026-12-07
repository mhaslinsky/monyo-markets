import assert from "node:assert/strict";
import test from "node:test";
import { emptyState } from "@monyo-markets/contract";
import { htmlString, renderProfileContent } from "@monyo-markets/site-server/profile-content";

test("profile ids and the bust gradient are scoped to each page's prefix", () => {
  const state = { ...emptyState(), players: { U1: { balance: 900, allowancePeriodStart: 0, bankruptcyCount: 0, bankruptcyMonth: null } } };
  const [me, player] = ["me", "player-U1"].map(prefix =>
    htmlString(renderProfileContent(state, "U1", "U1", new Map(), 0, prefix).content));
  const ids = (markup: string) => [...markup.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(ids(me), ["me-bankruptcy-info", "me-bust-fill", "me-open", "me-history"]);
  assert.deepEqual(ids(player).filter(id => ids(me).includes(id)), []);
  assert.match(player, /<rect class="bust-fill" fill="url\(#player-U1-bust-fill\)"/);
});
