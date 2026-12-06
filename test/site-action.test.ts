import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { balanceClient, redirectAfterActionWrite } from "@monyo-markets/site-server";
import { snapshotReader } from "@monyo-markets/site-server";
import { emptyState } from "@monyo-markets/contract";

test("write redirects bypass the stat cache once and reject fallback revisions", async () => {
  const reads: boolean[] = [];
  const flash = (notice: string) => notice;
  const ready = await redirectAfterActionWrite(3, (force = false) => {
    reads.push(force);
    return { value: { ...emptyState(), revision: force ? 3 : 2 }, fallback: false };
  }, flash);
  assert.deepEqual(reads, [false, true]);
  assert.deepEqual(ready, { status: 303, body: "", headers: { Location: "/" } });
  const stale = await redirectAfterActionWrite(3, () => ({
    value: { ...emptyState(), revision: 3 }, fallback: true,
  }), flash);
  assert.deepEqual(stale.headers, { Location: "/", "Set-Cookie": "Catching up" });
});

test("snapshot reads can bypass an unchanged stat key and identify a parse fallback", (context) => {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-snapshot-"));
  context.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const path = join(dataDir, "snapshot.json");
  const time = 1_700_000_000;
  writeFileSync(path, "1");
  utimesSync(path, time, time);
  const initial = statSync(path, { bigint: true });
  const snapshot = snapshotReader(path, (bytes) => JSON.parse(bytes.toString()), () => {});
  assert.deepEqual(snapshot.read(), { value: 1, fallback: false });
  writeFileSync(path, "2");
  utimesSync(path, time, time);
  const rewritten = statSync(path, { bigint: true });
  assert.deepEqual([rewritten.ino, rewritten.mtimeNs, rewritten.size], [initial.ino, initial.mtimeNs, initial.size]);
  assert.deepEqual(snapshot.read(), { value: 1, fallback: false });
  assert.deepEqual(snapshot.read(true), { value: 2, fallback: false });
  writeFileSync(path, "bad");
  assert.deepEqual(snapshot.read(), { value: 2, fallback: true });
});

test("revision waiting stops at two seconds or on the first fresh revision", async () => {
  for (const [arrivesAt, expectedTime] of [[Infinity, 2000], [150, 150]]) {
    let time = 0;
    const read = () => ({ value: { ...emptyState(), revision: time >= arrivesAt ? 3 : 2 }, fallback: false });
    const response = await redirectAfterActionWrite(3, read, (notice) => notice, {
      now: () => time,
      wait: async (ms) => {
        assert.ok(ms > 0 && time + ms <= 2000);
        time += ms;
      },
    });
    assert.equal(time, expectedTime);
    assert.deepEqual(response.headers, {
      Location: "/", ...(arrivesAt === Infinity ? { "Set-Cookie": "Catching up" } : {}),
    });
  }
});

test("the action client logs one sanitized timeout with the response status", async () => {
  const logs: string[] = [];
  const config = { url: new URL("http://127.0.0.1/action"), secret: "fixture action secret".repeat(2) };
  const probe = balanceClient(config, Date.now, (line) => logs.push(line), async (_url, options) => {
    assert.equal(options?.redirect, "error");
    const response = new Response(null, { status: 503 });
    response.json = async () => { throw new DOMException("Fixture response body", "TimeoutError"); };
    return response;
  });
  assert.deepEqual(await probe("U123"), { kind: "outcome-unknown" });
  assert.deepEqual(logs, ["Bot action failed timeout status=503"]);
});
