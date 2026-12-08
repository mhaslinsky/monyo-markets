import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState } from "@monyo-markets/contract";
import { createManageRoute, MANAGE_COOKIE, parseCookies } from "@monyo-markets/site-server";

const origin = "https://markets.example";
const viewer = { userId: "UADMIN", session: "session", marketId: "00000000-0000-4000-8000-000000000001" };

for (const payload of [{ kind: "resolve", winner: "YES" }, { kind: "void" }] as Record<string, string>[]) {
  test(`site ${payload.kind} requires a session- and payload-bound confirmation`, async () => {
    const posted: object[] = [];
    const secret = "test".repeat(8);
    const route = createManageRoute({ origin, secret, action: { secret, url: new URL("http://127.0.0.1/action") } },
      () => ({ value: emptyState(), fallback: false }), () => 1000, async (_url, init) => {
        posted.push(JSON.parse(String(init?.body)));
        return Response.json({ kind: "updated", revision: 0, announcementFailed: false });
      });
    const requestId = route.requestId();
    function send(fields: Record<string, string> = {}, who = viewer) {
      const body = new Request(origin, { method: "POST", body: new URLSearchParams({
        ...payload, request: requestId, csrf: route.csrf(who.session), ...fields,
      }) });
      return route.submit({ method: "POST", body, origin, fetchSite: "same-origin" }, who);
    }
    assert.equal((await send({ confirmation: "forged" })).status, 403);
    const first = await send();
    assert.equal(first.status, 303);
    assert.equal(posted.length, 0);
    const cookie = parseCookies(first.headers["Set-Cookie"] as string).get(MANAGE_COOKIE);
    const panel = route.panel(viewer, cookie);
    assert.deepEqual(panel?.decision, payload);
    assert.ok(panel?.proof);
    assert.equal((await send({ confirmation: panel.proof }, { ...viewer, session: "other" })).status, 403);
    assert.equal((await send({ confirmation: panel.proof, request: route.requestId() })).status, 403);
    if (payload.kind === "resolve") assert.equal((await send({ confirmation: panel.proof, winner: "NO" })).status, 403);
    assert.equal((await send({ confirmation: panel.proof })).status, 303);
    assert.deepEqual(posted, [{ ...payload, marketId: viewer.marketId, actorId: viewer.userId, requestId, at: 1000 }]);
  });
}
