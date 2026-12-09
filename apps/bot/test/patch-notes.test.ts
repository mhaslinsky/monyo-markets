import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseState } from "@monyo-markets/contract";
import { signedAction } from "../../../packages/site-server/src/actions.ts";
import { startActionListener } from "../src/actions/index.ts";
import { openEngine } from "../src/engine/index.ts";

test("signed patch notes acknowledgements persist for returning and new players", async (context) => {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-notes-"));
  const now = () => Date.parse("2026-12-09");
  const engine = openEngine({ dataDir, now });
  context.after(() => { engine[Symbol.dispose](); rmSync(dataDir, { recursive: true, force: true }); });
  const state = () => parseState(readFileSync(join(dataDir, "state.json")));
  engine.act("URETURN", { kind: "balance" });
  assert.equal(state().players.URETURN.notesSeen, undefined);
  const secret = "test".repeat(8);
  const listener = await startActionListener({ host: "127.0.0.1", port: 0, secret }, {
    now, startedAt: now() - 4000, checkMember: async () => "member", readBalance: engine.readBalance,
    trade: () => ({ status: 409 }), acknowledgeNotes: engine.acknowledgeNotes,
  });
  context.after(() => listener[Symbol.asyncDispose]());
  const address = listener.address();
  assert(address && typeof address === "object");
  const send = signedAction({ secret, url: new URL(`http://127.0.0.1:${address.port}/action`) }, now);
  const acknowledge = async (actorId: string, noteId: unknown) => {
    const response = await send({ kind: "acknowledgeNotes", actorId, noteId, requestId: randomUUID() }, AbortSignal.timeout(3000));
    await response.text();
    return response.status;
  };
  assert.equal(await acknowledge("URETURN", 2), 200);
  assert.equal(state().players.URETURN.notesSeen, 2);
  assert.equal(await acknowledge("URETURN", 1), 200);
  assert.equal(state().players.URETURN.notesSeen, 2);
  assert.equal(await acknowledge("UNEW", "2"), 400);
  assert.equal(state().players.UNEW, undefined);
  assert.equal(await acknowledge("UNEW", 2), 200);
  assert.equal(state().players.UNEW.notesSeen, 2);
  assert.equal(await acknowledge("UNEW", 2), 200);
  assert.deepEqual(state().economy?.filter(({ userId }) => userId === "UNEW"), [
    { at: new Date(now()).toISOString(), kind: "signup", amount: 1000, userId: "UNEW" },
  ]);
});
