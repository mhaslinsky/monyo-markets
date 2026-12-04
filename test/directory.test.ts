import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { webApi } from "@slack/bolt";
import { publishDirectory } from "../src/directory.ts";
import { openEngine } from "../src/engine.ts";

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
    playerIds: () => [],
    client: () => ({
      info: async () => ({ ok: true }),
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

test("directory adds profiles and preserves membership through profile failures", async (context) => {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-profiles-"));
  const engine = openEngine({ dataDir, adminIds: ["admin"], now: () => 0, writeState: () => assert.fail("Unexpected state write") });
  context.after(() => { engine[Symbol.dispose](); rmSync(dataDir, { recursive: true, force: true }); });
  assert.deepEqual(engine.playerIds(), []);
  const read = () => JSON.parse(readFileSync(join(dataDir, "directory.json"), "utf8"));
  const hour = 3_600_000;
  let now = 0, calls = 0, scopeLogs = 0, failure = "";
  const members = ["display", "real"];
  const image = "https://avatars.slack-edge.com/photo";
  let tick: () => Promise<void> = async () => assert.fail("No scheduled refresh");
  const publisher = publishDirectory({
    dataDir, marketChannel: "C123", now: () => now, monotonicNow: () => now,
    playerIds: () => ["handle"],
    client: () => ({
      members: async () => ({ ok: true, members }),
      info: async ({ user }: { user: string }) => {
        calls++;
        if (failure) { now++; throw new webApi.WebAPIPlatformError({ ok: false, error: failure }); }
        return { ok: true, user: { name: " handle ", profile: {
          display_name: user === "display" ? " " + "D".repeat(81) : " ",
          real_name: user === "handle" ? "" : " Real ",
          image_72: user === "display" ? image : "https://avatars.slack-edge.com.example.org/photo",
        } } };
      },
    }),
    schedule(refresh) { tick = refresh; return () => {}; },
    log(message) { if (message.includes("missing_scope")) scopeLogs++; },
  });
  context.after(publisher.stop);
  await publisher.initial;
  const profiles = { display: { name: "D".repeat(80), image }, real: { name: "Real", image: null }, handle: { name: "handle", image: null } };
  await context.test("normalizes names and images", () => assert.deepEqual(read().profiles, profiles));
  await context.test("skips Slack while cached", async () => { now = hour - 1; await tick(); assert.equal(calls, 3); });
  failure = "internal_error"; now = hour;
  await tick();
  await context.test("keeps membership and start time on failure", () =>
    assert.deepEqual([read().memberIds, read().updatedAt, now > hour], [members, new Date(hour).toISOString(), true]));
  await context.test("falls back to stale profiles and omits them on missing scope", async () => {
    const stale = read().profiles;
    failure = "missing_scope"; await tick(); await tick();
    assert.deepEqual([stale, read().memberIds, read().profiles, scopeLogs], [profiles, members, undefined, 1]);
  });
});
