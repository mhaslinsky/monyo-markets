import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState } from "@monyo-markets/contract";
import type { State } from "@monyo-markets/contract";
import { createManageRoute, createPlayerEventRoute, MANAGE_COOKIE, marketControls, parseCookies, recentAdminAudit, signedCookies } from "@monyo-markets/site-server";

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

for (const payload of [
  { kind: "editMarket", question: "Updated question?", criteria: "Check the result", originalExcludedIds: "[]", "exclude-UPLAYER": "on" },
  { kind: "reopenMarket", expectedSettlement: '{"status":"resolved","winner":"YES"}' },
] as Record<string, string>[]) {
  test(`site ${payload.kind} requires an admin and a reason`, async () => {
    const state = { ...emptyState(), admins: [viewer.userId], moderators: ["UMOD"] };
    const posted: object[] = [];
    const secret = "test".repeat(8);
    const route = createManageRoute({ origin, secret, action: { secret, url: new URL("http://127.0.0.1/action") } },
      () => ({ value: state, fallback: false }), () => 1000, async (_url, init) => {
        posted.push(JSON.parse(String(init?.body)));
        return Response.json({ kind: "updated", revision: 0, announcementFailed: false });
      });
    const request = route.requestId();
    function send(userId: string, reason: string, extra = {}, clear = false) {
      const body = new Request(origin, { method: "POST", body: new URLSearchParams({
        ...(clear ? { kind: payload.kind, question: payload.question, criteria: payload.criteria } : payload),
        request, csrf: route.csrf(viewer.session), reason, ...extra,
      }) });
      return route.submit({ method: "POST", body, origin, fetchSite: "same-origin" }, { ...viewer, userId });
    }
    for (const userId of ["UPLAYER", "UMOD"]) assert.equal((await send(userId, "Correction")).status, 403);
    assert.equal((await send(viewer.userId, "  ")).status, 400);
    assert.equal(posted.length, 0);
    const response = await send(viewer.userId, " Correction ");
    assert.equal(response.status, 303);
    assert.equal(response.headers.Location, "/admin?tab=markets");
    assert.match(String(response.headers["Set-Cookie"]), /; Path=\/admin;/);
    const expected = payload.kind === "editMarket"
      ? { question: payload.question, criteria: payload.criteria, excludedIds: ["UPLAYER"], closeAt: null, decideAt: null }
      : { expectedSettlement: JSON.parse(payload.expectedSettlement) };
    assert.deepEqual(posted, [{ kind: payload.kind, ...expected, reason: "Correction", marketId: viewer.marketId,
      actorId: viewer.userId, requestId: request, at: 1000 }]);
    if (payload.kind === "editMarket") {
      assert.equal((await send(viewer.userId, "Question only", { originalExcludedIds: '["UPLAYER"]' })).status, 303);
      assert.equal(Object.hasOwn(posted[1], "excludedIds"), false);
      assert.equal((await send(viewer.userId, "Clear list", { originalExcludedIds: '["UPLAYER"]' }, true)).status, 303);
      assert.deepEqual(Object.getOwnPropertyDescriptor(posted[2], "excludedIds")?.value, []);
    }
  });
}

test("flag undo returns to Economy with its notice visible", async () => {
  const secret = "test".repeat(8);
  const now = () => Date.parse("2026-12-01T12:00:00Z");
  const state = { ...emptyState(), admins: [viewer.userId] };
  const route = createManageRoute({ origin, secret, action: { secret, url: new URL("http://127.0.0.1/action") } },
    () => ({ value: state, fallback: false }), now, async () =>
      Response.json({ kind: "updated", revision: 0, announcementFailed: false }));
  const kind = "undoTrades";
  const request = route.requestId();
  const csrf = route.csrf(viewer.session);
  const receipt = signedCookies(secret, now).sign(MANAGE_COOKIE, {
    ...viewer, owner: csrf, kind, requestId: request, fromFlag: true, preview: "reviewed-trades",
    startAt: "2026-12-01T11:58:00.000Z", endAt: "2026-12-01T11:59:00.000Z",
  }, 300);
  const confirmation = parseCookies(receipt).get(MANAGE_COOKIE);
  assert.ok(confirmation);
  for (const [fields, notice] of [[{ flag: "resolved-flag" }, "Enter a valid trade window."],
    [{ confirmation }, "Trades undone."]] as const) {
    const body = new Request(origin, { method: "POST", body: new URLSearchParams({ kind, request, csrf, ...fields }) });
    const response = await route.submit({ method: "POST", body, origin, fetchSite: "same-origin" }, viewer);
    assert.deepEqual([response.status, response.headers.Location], [303, "/admin?tab=economy"], notice);
    const cookie = [response.headers["Set-Cookie"]].flat()[0];
    assert.equal(route.adminNotice(viewer.session, parseCookies(cookie).get(MANAGE_COOKIE)), notice);
  }
});

test("admin audit shows the 30 most recent entries in descending time order", () => {
  const auditLog = Array.from({ length: 32 }, (_, index) => ({
    at: new Date(index * 1000).toISOString(), action: "editMarket" as const, source: "site" as const,
    adminId: viewer.userId, subject: String(index), changes: [], reason: "Correction",
  }));
  const ordered = recentAdminAudit({ ...emptyState(), auditLog: auditLog.toReversed() });
  assert.equal(ordered.length, 30);
  assert.deepEqual([ordered.at(0)?.subject, ordered.at(-1)?.subject], ["31", "2"]);
  const noteEdit = { ...auditLog[0]!, action: "setMarketNote" as const };
  assert.deepEqual(recentAdminAudit({ ...emptyState(), auditLog: [noteEdit] }, false), [noteEdit], "moderators see note edits");
});

test("a player create the site has not caught up to lands on the new-event form", async () => {
  let clock = 0;
  const secret = "test".repeat(8);
  const route = createPlayerEventRoute({ origin, secret, action: { secret, url: new URL("http://127.0.0.1/action") } }, () => ({ value: emptyState(), fallback: false }),
    () => 1000, async () => Response.json({ kind: "eventCreated", eventId: viewer.marketId, revision: 1 }), { now: () => clock, wait: async ms => { clock += ms; } });
  const body = new Request(origin, { method: "POST", body: new URLSearchParams({ csrf: route.csrf(viewer.session), request: route.requestId(), kind: "event", name: "Party", description: "", startsAt: "2027-03-14T01:30", endsAt: "2027-03-14T03:30" }) });
  const response = await route.submit({ method: "POST", body, origin, fetchSite: "same-origin" }, viewer);
  assert.deepEqual([response.headers.Location, route.notice(viewer.session, parseCookies(String(response.headers["Set-Cookie"])).get(MANAGE_COOKIE))], ["/events/new", "Event saved. Catching up."]);
});

test("an admin who created and bet on a market keeps its controls, and a moderator creator hands off", () => {
  const marketId = "00000000-0000-4000-8000-000000000002";
  const closeAt = new Date(5_000_000).toISOString();
  const state = (creatorId: string) => ({
    ...emptyState(), admins: ["UADMIN"], moderators: ["UMOD"],
    markets: { [marketId]: {
      id: marketId, creatorId, question: "Will it rain?", criteria: "Rain falls.", excludedIds: [],
      jobDeclaration: "not-about-a-job", createdAt: new Date(0).toISOString(), closeAt, earlyClosed: false,
      settlement: null, liquidity: 100, outstanding: { YES: 10, NO: 0 },
      positions: { [creatorId]: { shares: { YES: 10, NO: 0 }, netCredits: -5 } },
    } },
  }) as State;
  const controls = (creatorId: string, overrides: Partial<State["markets"][string]> = {}) => {
    const current = state(creatorId);
    const market = { ...current.markets[marketId], ...overrides };
    return marketControls({ ...current, markets: { [marketId]: market } }, market, creatorId, 1000);
  };
  const closed = { earlyClosed: true };
  const resolved = { earlyClosed: true, settlement: { status: "resolved", winner: "YES", settledAt: new Date(500).toISOString() } } as const;
  const admin = controls("UADMIN");
  assert.deepEqual([admin.close, admin.void, admin.settleNow, admin.editCloseTime], [true, true, true, true]);
  assert.deepEqual([controls("UADMIN", closed).resolve, controls("UADMIN", resolved).reopen], [true, true]);
  const moderator = controls("UMOD");
  assert.deepEqual([moderator.close, moderator.void, moderator.settleNow], [false, false, false]);
  assert.equal(controls("UMOD", closed).resolve, false);
});
