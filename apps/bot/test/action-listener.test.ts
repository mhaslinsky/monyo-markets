import assert from "node:assert/strict";
import { createHmac, hkdfSync, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openEngine } from "../src/engine/index.ts";
import { parseState } from "@monyo-markets/contract";
import { UnconfirmedSaveError } from "../src/storage/index.ts";
import { channelMembership } from "../src/membership/index.ts";

test("balance leaves new and allowance-due players untouched", (context) => {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-balance-"));
  const path = join(dataDir, "state.json");
  let now = Date.parse("2026-04-01");
  const engine = openEngine({ dataDir, now: () => now, adminIds: [], allowancePeriod: "monthly" });
  context.after(() => { engine[Symbol.dispose](); rmSync(dataDir, { recursive: true, force: true }); });
  assert.deepEqual(engine.readBalance("UALICE"), { player: null, revision: 0 });
  assert.equal(existsSync(path), false);
  const { balance } = engine.act("UALICE", { kind: "balance" });
  const before = readFileSync(path);
  for (const revision of [null, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => parseState(Buffer.from(JSON.stringify({ ...JSON.parse(before.toString()), revision }))));
  }
  now = Date.parse("2026-05-01");
  assert.deepEqual(engine.readBalance("UNEW"), { player: null, revision: 1 });
  assert.equal(engine.readBalance("UALICE").player?.balance, balance);
  assert.equal(engine.readBalance("UALICE").revision, 1);
  assert.deepEqual(readFileSync(path), before);
});

test("website membership caches late success and retries after an abort", async (context) => {
  const { startActionListener } = await import("../src/actions/index.ts");
  let time = 0;
  let lookups = 0;
  let refreshSignal: AbortSignal | undefined;
  const timers = new Map<number, () => void>();
  const started = Promise.withResolvers<void>();
  const late = Promise.withResolvers<{ ok: true; members: string[] }>();
  const membership = channelMembership({
    conversations: { members: async () => ({ ok: true, members: ["UMEMBER"] }) },
    websiteConversations: (signal) => ({ members: async () => {
      refreshSignal = signal;
      if (++lookups === 1) { started.resolve(); return late.promise; }
      if (lookups === 2) return new Promise<never>((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
      return { ok: true, members: ["UMEMBER"] };
    } }),
    marketChannel: "CHANNEL", isAdmin: (actorId) => actorId === "UADMIN", monotonicNow: () => time,
    schedule: (expire, delay) => { timers.set(delay, expire); return undefined; }, log: () => {},
  });
  await membership.verify();
  time = 59_999;
  assert.equal(await membership.checkMember("UADMIN"), "absent");
  assert.equal(await membership.checkMember("UMEMBER"), "member");
  time = 60_000;
  const secret = "test".repeat(8);
  const key = Buffer.from(hkdfSync("sha256", secret, "", "monyo action channel v1", 32));
  const listener = await startActionListener({ secret, port: 0 }, {
    startedAt: 0, now: () => time, checkMember: membership.checkMember,
    readBalance: () => ({ player: null, revision: 0 }), trade: () => ({ status: 409 }),
  });
  context.after(() => listener[Symbol.asyncDispose]());
  const address = listener.address();
  assert(address && typeof address === "object");
  const { port } = address;
  function probe() {
    const body = JSON.stringify({ kind: "balance", actorId: "UMEMBER", at: time, requestId: randomUUID() });
    return fetch(`http://127.0.0.1:${port}/action`, {
      method: "POST", body, headers: { "content-type": "application/json",
        "x-action-signature": createHmac("sha256", key).update("v1\nPOST\n/action\n").update(body).digest("hex") },
    });
  }
  const first = probe();
  await started.promise;
  time += 2000;
  timers.get(2000)?.();
  assert.equal((await first).status, 503);
  const probes = ["UMEMBER", "UMEMBER", "UADMIN"].map(membership.checkMember);
  assert.equal(lookups, 1);
  assert.deepEqual(await Promise.all(probes), ["unavailable", "unavailable", "unavailable"]);
  time++;
  late.resolve({ ok: true, members: ["UMEMBER"] });
  assert.equal((await probe()).status, 200);
  assert.equal(lookups, 1);
  time = 120_000;
  const stalled = membership.checkMember("UMEMBER");
  time += 2000;
  timers.get(2000)?.();
  assert.equal(await stalled, "unavailable");
  time += 8000;
  const aborted = new Promise<void>((resolve) => refreshSignal?.addEventListener("abort", () => resolve(), { once: true }));
  timers.get(10_000)?.();
  await aborted;
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(await membership.checkMember("UMEMBER"), "member");
  assert.equal(lookups, 3);
});

test("HTTP authenticates before decoding and claims each id once", async (context) => {
  const { actionConfig, startActionListener } = await import("../src/actions/index.ts");
  const secret = "test".repeat(8);
  assert.equal(actionConfig({}), undefined);
  assert.throws(() => actionConfig({ ACTION_SECRET: secret }));
  assert.throws(() => actionConfig({ ACTION_SECRET: "short", ACTION_PORT: "8081" }));
  assert.deepEqual(actionConfig({ ACTION_SECRET: ` ${secret} `, ACTION_PORT: " 8081 " }), { secret, port: 8081 });
  assert.throws(() => actionConfig({ ACTION_SECRET: ` ${secret}`, SESSION_SECRET: `${secret} `, ACTION_PORT: "8081" }));
  let now = 100_000;
  let membership: "member" | "absent" | "unavailable" = "member";
  let holdMembership: (() => Promise<void>) | undefined;
  let error: Error | undefined;
  const notes: object[] = [];
  const listener = await startActionListener({ secret, port: 0 }, {
    now: () => now, startedAt: now - 1,
    checkMember: async () => { await holdMembership?.(); return membership; },
    readBalance: () => {
      if (error) throw error;
      return { player: null, revision: 3 };
    },
    trade: (...args) => args[3].kind === "confirm" ? { status: 409 } : { status: 422, body: { kind: "refused", text: "Market not found" } },
    manage: async (_actorId, _requestId, _digest, change) => {
      notes.push(change);
      return { kind: "updated", revision: 4, announcementFailed: false };
    },
  });
  context.after(() => listener[Symbol.asyncDispose]());
  const address = listener.address();
  assert(address && typeof address === "object");
  const key = Buffer.from(hkdfSync("sha256", secret, "", "monyo action channel v1", 32));
  const send = (body: string, prefix = "v1\nPOST\n/action\n", contentType = "application/json", signedBody = body) => fetch(`http://127.0.0.1:${address.port}/action`, {
    method: "POST", body, headers: {
      "content-type": contentType,
      "x-action-signature": createHmac("sha256", key).update(prefix).update(signedBody).digest("hex"),
    },
  });
  assert.equal((await send("{}", undefined, "text/plain")).status, 415);
  assert.equal((await send(" ".repeat(1025))).status, 413);
  for (const prefix of ["v2\nPOST\n/action\n", "v1\nGET\n/action\n", "v1\nPOST\n/other\n"]) {
    assert.equal((await send("{", prefix)).status, 401);
  }
  assert.equal((await send("{")).status, 400);
  assert.equal((await send(JSON.stringify({ kind: "post", actorId: "UALICE", at: now, requestId: randomUUID() }))).status, 400);
  const [quote, retryId] = [{ kind: "quote", marketId: randomUUID(), trade: "sell", side: "Rain", amount: 1 }, randomUUID()];
  const malformed = [{ ...quote, amount: undefined }, { ...quote, extra: 1 }, { ...quote, amount: 1.5 }, { ...quote, side: " Rain" },
    { ...quote, trade: "hold" }, { ...quote, marketId: "market" }, { kind: "confirm" }, { kind: "confirm", quoteId: "quote" }];
  for (const [fields, status] of [...malformed.map((fields) => [fields, 400] as const), [{ kind: "confirm", quoteId: randomUUID(), side: "YES" }, 400],
    [{ ...quote, requestId: retryId }, 422], [{ ...quote, requestId: retryId }, 422], [{ kind: "confirm", quoteId: randomUUID() }, 409]] as const) {
    assert.equal((await send(JSON.stringify({ actorId: "UQUOTE", at: now + 3000, requestId: randomUUID(), ...fields }))).status, status);
  }
  const action = (at = now, actorId = "UALICE") => JSON.stringify({ kind: "balance", actorId, at, requestId: randomUUID() });
  assert.equal((await send(action(now + 2998))).status, 401);
  assert.equal((await send(action(now + 3001))).status, 401);
  assert.equal((await send(action(now + 0.5))).status, 400);
  assert.equal((await send(action(now + 3000))).status, 200);
  now += 40_000;
  assert.equal((await send(action(now - 30_001))).status, 401);
  assert.equal((await send(action(now - 30_000))).status, 200);
  const body = action();
  assert.equal((await send(`${body} `, undefined, undefined, body)).status, 401);
  const firstCheck = Promise.withResolvers<void>();
  const secondCheck = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let arrivals = 0;
  holdMembership = () => {
    (++arrivals === 1 ? firstCheck : secondCheck).resolve();
    return release.promise;
  };
  const first = send(body);
  await firstCheck.promise;
  const second = send(body);
  try { await Promise.race([second, secondCheck.promise]); } finally { release.resolve(); }
  const replies = await Promise.all([first, second]);
  holdMembership = undefined;
  assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 409]);
  assert.equal(arrivals, 1);
  assert.deepEqual(await replies.find((reply) => reply.ok)?.json(), { kind: "ok", player: null, revision: 3 });
  membership = "absent";
  assert.equal((await send(action())).status, 403);
  membership = "unavailable";
  assert.equal((await send(action())).status, 503);
  membership = "member";
  error = new Error("private detail");
  assert.deepEqual(await (await send(action())).json(), { kind: "failed" });
  error = new UnconfirmedSaveError("private path");
  assert.deepEqual(await (await send(action())).json(), { kind: "outcome-unknown" });
  error = undefined;
  assert.equal((await send(action())).status, 200);
  const throttled = action();
  const reply = await send(throttled);
  assert.equal(reply.status, 429);
  assert.equal(reply.headers.get("retry-after"), "1");
  now += 1000;
  assert.equal((await send(throttled)).status, 200);
  now += 40_000;
  const oldest = action(now + 3000, "U0");
  for (let index = 0; index < 2000; index++) {
    if (index > 0 && index % 60 === 0) now += 1000;
    const actor = `U${index % 10}`;
    assert.equal((await send(index === 0 ? oldest : action(now + 3000, actor))).status, 200);
    if (index === 59) assert.equal((await send(action(now, "UGLOBAL"))).status, 429);
  }
  assert.equal((await send(action(now, "UCACHE"))).status, 429);
  assert.equal((await send(oldest)).status, 409);
  now += 1000;
  const note = { kind: "setMarketNote", marketId: randomUUID(), text: "Rain confirmed" };
  const submit = (change: object) => send(JSON.stringify({ ...change, actorId: "UALICE", at: now, requestId: randomUUID() }));
  assert.equal((await submit({ ...note, notify: true })).status, 400);
  const saved = await submit(note);
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { kind: "updated", revision: 4, announcementFailed: false });
  assert.deepEqual(notes, [note]);
  const settle = { kind: "settleNow", marketId: randomUUID(), winner: "YES", eventAt: new Date(now).toISOString(), preview: "a".repeat(64) };
  for (const invalid of [{ marketId: "market" }, { winner: "x".repeat(41) }, { eventAt: "2026-12-10T12:00:00-05:00" }, { preview: "g".repeat(64) }]) {
    assert.equal((await submit({ ...settle, ...invalid })).status, 400);
  }
  assert.equal((await submit(settle)).status, 200);
  assert.deepEqual(notes, [note, settle]);
  const flag = { kind: "setFeatureFlag", flag: "cosmetics", value: "staff", reason: "Staff preview" };
  for (const invalid of [{ flag: "unknown" }, { value: "on" }, { reason: undefined }, { reason: " " }, { extra: true }]) {
    assert.equal((await submit({ ...flag, ...invalid })).status, 400);
  }
  assert.equal((await submit(flag)).status, 200);
  assert.deepEqual(notes, [note, settle, flag]);
  const log = context.mock.method(console, "error", () => {});
  listener.emit("error", new Error("fixture listener error"));
  assert.equal(log.mock.callCount(), 1);
});
