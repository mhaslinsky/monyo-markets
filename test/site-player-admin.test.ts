import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { emptyState } from "@monyo-markets/contract";
import * as site from "@monyo-markets/site-server";
import { requestDigest } from "../apps/bot/src/actions/index.ts";
import { openEngine } from "../apps/bot/src/engine/index.ts";

const origin = "https://markets.example";
const secret = "test".repeat(8);
const viewer = { userId: "UADMIN", session: "admin-session", playerId: "UADMIN", knownMember: true };
const now = () => 1000;

function fixture(fetchAction: typeof fetch = async () => { assert.fail("Unexpected bot call"); }) {
  const state = { ...emptyState(), admins: ["UADMIN"], moderators: ["UMOD"] };
  state.players.UADMIN = { balance: 1000, bankruptcyCount: 0, bankruptcyMonth: null, allowancePeriodStart: 0 };
  const route = site.createPlayerAdminRoute({ origin, secret, action: { secret, url: new URL("http://127.0.0.1/action") } },
    () => ({ value: state, fallback: false }), now, fetchAction);
  function send(values: Record<string, string>, access: typeof viewer | null = viewer) {
    const body = new Request(origin, { method: "POST", body: new URLSearchParams({
      csrf: route.csrf(access?.session ?? ""), ...values,
    }) });
    return route.submit({ method: "POST", body, origin, fetchSite: "same-origin" }, access);
  }
  function panel(reply: Awaited<ReturnType<typeof send>>) {
    return route.panel(viewer, site.parseCookies(reply.headers["Set-Cookie"] as string).get(site.PLAYER_ADMIN_COOKIE));
  }
  return { route, send, panel, state };
}

test("player admin refuses signed-out users, plain players and moderators", async () => {
  const { send } = fixture();
  for (const [access, expected] of [[null, 401], [{ ...viewer, userId: "UPLAYER" }, 403],
    [{ ...viewer, userId: "UMOD" }, 403]] as const) {
    assert.equal((await send({ kind: "resetPlayer", reason: "Correction" }, access)).status, expected);
  }
});

test("player balance review shows both amounts and binds confirmation to the session", async () => {
  const { send, panel } = fixture();
  const review = panel(await send({ kind: "adjustBalance", direction: "deduct", amount: "25", reason: "Correction" }));
  assert.equal(review?.pending?.change.kind, "adjustBalance");
  assert.deepEqual(review?.pending?.balance, { before: 1000, after: 975 });
  assert.ok(review?.pending?.proof);
  assert.equal((await send({ confirmation: review.pending.proof }, { ...viewer, session: "other" })).status, 403);
  assert.equal((await send({ confirmation: review.pending.proof }, { ...viewer, playerId: "UOTHER" })).status, 403);
});

test("player admin requires a reason for every change", async () => {
  const { send } = fixture();
  for (const kind of ["adjustBalance", "undoBankruptcy", "resetPlayer", "setAdmin", "setModerator"]) {
    const fields: Record<string, string> = kind === "adjustBalance" ? { amount: "5", direction: "grant" }
      : kind === "setAdmin" || kind === "setModerator" ? { enabled: "true" } : {};
    for (const reason of ["", "   "]) {
      assert.equal((await send({ kind, reason, ...fields })).status, 400);
    }
  }
});

test("player admin shows the engine's last-admin refusal", async context => {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-player-admin-"));
  context.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const engine = openEngine({ dataDir, now, adminIds: [viewer.userId] });
  context.after(() => engine[Symbol.dispose]());
  const { send, panel } = fixture(async (_url, init) => {
    const { actorId, requestId, at: _at, ...change } = JSON.parse(String(init?.body));
    try {
      engine.sitePlayerAdmin(actorId, requestId, requestDigest(actorId, change), change);
      assert.fail("Engine accepted removal of its last admin");
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "Error") throw error;
      return Response.json({ kind: "refused", text: error.message }, { status: 422 });
    }
  });
  const review = panel(await send({ kind: "setAdmin", enabled: "false", reason: "Off rotation" }));
  assert.ok(review?.pending?.proof);
  assert.equal(panel(await send({ confirmation: review.pending.proof }))?.notice, "Cannot remove the last admin");
});

test("player admin rejects stale balance reviews and persists successful request IDs", context => {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-player-replay-"));
  context.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const options = { dataDir, now, adminIds: [viewer.userId] };
  const change = { kind: "adjustBalance", playerId: viewer.playerId, delta: 25, expectedBalance: 1000, reason: "Correction" } as const;
  const digest = requestDigest(viewer.userId, change);
  const initial = openEngine(options);
  try {
    initial.act(viewer.userId, { kind: "balance" });
    assert.throws(() => initial.sitePlayerAdmin(viewer.userId, "stale", digest, { ...change, expectedBalance: 999 }),
      /Balance changed. Review again/);
    initial.sitePlayerAdmin(viewer.userId, "saved", digest, change);
  } finally {
    initial[Symbol.dispose]();
  }
  const engine = openEngine(options);
  context.after(() => engine[Symbol.dispose]());
  engine.sitePlayerAdmin(viewer.userId, "saved", digest, change);
  const different = { ...change, delta: 50 };
  assert.deepEqual(engine.sitePlayerAdmin(viewer.userId, "saved", requestDigest(viewer.userId, different), different),
    { conflict: true });
  assert.equal(engine.readBalance(viewer.userId).player?.balance, 1025);
});

test("player admin retries a lost balance response with the original request ID", async context => {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-player-retry-"));
  const engine = openEngine({ dataDir, now, adminIds: [viewer.userId] });
  context.after(() => { engine[Symbol.dispose](); rmSync(dataDir, { recursive: true, force: true }); });
  engine.act(viewer.userId, { kind: "balance" });
  const requests: string[] = [];
  const { send, panel } = fixture(async (_url, init) => {
    const { actorId, requestId, at: _at, ...change } = JSON.parse(String(init?.body));
    requests.push(requestId);
    engine.sitePlayerAdmin(actorId, requestId, requestDigest(actorId, change), change);
    if (requests.length === 1) throw new TypeError("Response lost after save");
    return Response.json({ kind: "updated", revision: 0 });
  });
  const review = panel(await send({ kind: "adjustBalance", direction: "grant", amount: "25", reason: "Correction" }));
  assert.ok(review?.pending?.proof);
  const lost = panel(await send({ confirmation: review.pending.proof }));
  assert.ok(lost?.pending?.proof);
  assert.equal(lost.notice, "Update unconfirmed.");
  assert.equal((await send({ confirmation: lost.pending.proof })).status, 303);
  assert.equal(requests.length, 2);
  assert.equal(requests[0], requests[1]);
  assert.equal(engine.readBalance(viewer.userId).player?.balance, 1025);
});
