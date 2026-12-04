import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openEngine } from "../src/engine.ts";
import { parseState } from "../src/state.ts";
import { UnconfirmedSaveError } from "../src/storage.ts";
import { channelMembership } from "../src/membership.ts";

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

test("website membership includes admins and expires at 60 seconds", async () => {
  let time = 0;
  let available = true;
  const membership = channelMembership({
    conversations: { members: async () => {
      if (!available) throw new Error("fixture offline");
      return { ok: true, members: ["UMEMBER"] };
    } },
    marketChannel: "CHANNEL", adminIds: ["UADMIN"], monotonicNow: () => time,
    schedule: setTimeout, log: () => {},
  });
  await membership.verify();
  available = false;
  time = 59_999;
  assert.equal(await membership.checkMember("UADMIN"), "absent");
  assert.equal(await membership.checkMember("UMEMBER"), "member");
  time = 60_000;
  assert.equal(await membership.checkMember("UMEMBER"), "unavailable");
});

test("HTTP authenticates before decoding and claims each id once", async (context) => {
  const { actionConfig, startActionListener } = await import("../src/action-listener.ts");
  const secret = "test".repeat(8);
  assert.equal(actionConfig({}), undefined);
  assert.throws(() => actionConfig({ ACTION_SECRET: secret }));
  assert.throws(() => actionConfig({ ACTION_SECRET: "short", ACTION_PORT: "8081" }));
  assert.throws(() => actionConfig({ ACTION_SECRET: secret, SESSION_SECRET: secret, ACTION_PORT: "8081" }));
  let now = 100_000;
  let membership: "member" | "absent" | "unavailable" = "member";
  let error: Error | undefined;
  const listener = await startActionListener({ secret, port: 0 }, {
    now: () => now, startedAt: now, checkMember: async () => membership,
    readBalance: () => {
      if (error) throw error;
      return { player: null, revision: 3 };
    },
  });
  context.after(() => listener[Symbol.asyncDispose]());
  const address = listener.address();
  assert(address && typeof address === "object");
  const send = (body: string, signed = true, contentType = "application/json") => fetch(`http://127.0.0.1:${address.port}/action`, {
    method: "POST", body, headers: {
      "content-type": contentType,
      "x-action-signature": signed ? createHmac("sha256", secret).update("v1\nPOST\n/action\n").update(body).digest("hex") : "",
    },
  });
  assert.equal((await send("{}", true, "text/plain")).status, 415);
  assert.equal((await send(" ".repeat(1025))).status, 413);
  assert.equal((await send("{", false)).status, 401);
  assert.equal((await send("{")).status, 400);
  assert.equal((await send(JSON.stringify({ kind: "post", actorId: "UALICE", at: now, requestId: randomUUID() }))).status, 400);
  const action = (at = now) => JSON.stringify({ kind: "balance", actorId: "UALICE", at, requestId: randomUUID() });
  assert.equal((await send(action(now - 1))).status, 401);
  assert.equal((await send(action(now + 3001))).status, 401);
  assert.equal((await send(action(now + 0.5))).status, 400);
  const body = action();
  const replies = await Promise.all([send(body), send(body)]);
  assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 409]);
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
  assert.equal((await send(action())).status, 200);
  const throttled = action();
  const reply = await send(throttled);
  assert.equal(reply.status, 429);
  assert.equal(reply.headers.get("retry-after"), "1");
  now += 1000;
  assert.equal((await send(throttled)).status, 200);
  now += 30_001;
  assert.equal((await send(body)).status, 401);
});
