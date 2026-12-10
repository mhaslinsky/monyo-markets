import assert from "node:assert/strict";
import test from "node:test";
import { emptyState, resolvePlayer } from "@monyo-markets/contract";
import { htmlString, renderProfileContent } from "@monyo-markets/site-server/profile-content";

test("profile IDs stay distinct and /me exposes the bankruptcy anchor", () => {
  const state = { ...emptyState(), players: { U1: { balance: 900, allowancePeriodStart: 0, bankruptcyCount: 0, bankruptcyMonth: null } } };
  const [me, player] = ["me", "player-U1"].map(prefix =>
    htmlString(renderProfileContent(state, "U1", "U1", id => resolvePlayer(id, new Map(), false), 0, prefix).content));
  const ids = (markup: string) => [...markup.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(ids(me), ["bankruptcy", "me-bankruptcy-info", "me-bust-fill", "me-open", "me-history"]);
  assert.deepEqual(ids(player).filter(id => ids(me).includes(id)), []);
  assert.match(player, /<rect class="bust-fill" fill="url\(#player-U1-bust-fill\)"/);
});
