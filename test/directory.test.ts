import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { publishDirectory } from "../src/directory.ts";

test("directory publishes only a complete read, stamps its start and preserves the last file on failure", async (context) => {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-directory-"));
  const path = join(dataDir, "directory.json");
  context.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const start = Date.parse("2026-12-01T12:00:00Z");
  let now = start;
  let repeatCursor = false;
  let firstPages = 0;
  const secondPage = Promise.withResolvers<{ ok: boolean; members: string[] }>();
  const paginating = Promise.withResolvers<void>();
  let tick: () => Promise<void> = async () => assert.fail("No scheduled refresh");
  const publisher = publishDirectory({
    dataDir, marketChannel: "C123", now: () => now, monotonicNow: () => now,
    client: () => ({
      async members({ cursor }) {
        if (!cursor) {
          firstPages++;
          return { ok: true, members: ["U123"], response_metadata: { next_cursor: "more" } };
        }
        if (repeatCursor) {
          repeatCursor = false;
          return { ok: true, members: ["U456"], response_metadata: { next_cursor: cursor } };
        }
        paginating.resolve();
        return secondPage.promise;
      },
    }),
    schedule(refresh) {
      tick = refresh;
      return () => {};
    },
    log: () => {},
  });
  context.after(publisher.stop);
  await paginating.promise;
  assert.throws(() => readFileSync(path), { code: "ENOENT" });
  await tick();
  assert.equal(firstPages, 1);
  now += 1000;
  secondPage.resolve({ ok: true, members: ["U456"] });
  await publisher.initial;
  const published = readFileSync(path, "utf8");
  assert.deepEqual(JSON.parse(published), {
    version: 1, updatedAt: new Date(start).toISOString(), channel: "C123", memberIds: ["U123", "U456"],
  });
  repeatCursor = true;
  await tick();
  assert.equal(readFileSync(path, "utf8"), published);
});
