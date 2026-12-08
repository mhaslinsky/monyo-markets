import assert from "node:assert/strict";
import fs, { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { webApi } from "@slack/bolt";
import { publishDirectory } from "../src/directory/index.ts";
import { openEngine } from "../src/engine/index.ts";

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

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
  await turn();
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
  let writes = 0;
  const engine = openEngine({ dataDir, now: () => 0,
    writeState(descriptor, contents) { writes++; writeFileSync(descriptor, contents); } });
  context.after(() => { engine[Symbol.dispose](); rmSync(dataDir, { recursive: true, force: true }); });
  assert.deepEqual(engine.playerIds(), []);
  engine.act("handle", { kind: "balance" });
  assert.deepEqual([engine.playerIds(), writes], [["handle"], 1]);
  const read = () => JSON.parse(readFileSync(join(dataDir, "directory.json"), "utf8"));
  const hour = 3_600_000;
  let now = 0, calls = 0, scopeLogs = 0, failure = "";
  const members = ["display", "real"];
  const image = "https://avatars.slack-edge.com/photo";
  let tick: () => Promise<void> = async () => assert.fail("No scheduled refresh");
  const publisher = publishDirectory({
    dataDir, marketChannel: "C123", now: () => now, monotonicNow: () => now,
    playerIds: () => engine.playerIds(),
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
  await turn();
  const profiles = { display: { name: "D".repeat(80), image }, real: { name: "Real", image: null }, handle: { name: "handle", image: null } };
  await context.test("normalizes names and images", () => assert.deepEqual(read().profiles, profiles));
  assert.equal(publisher.findUserByName("d".repeat(81)), "display");
  assert.deepEqual(["REAL", "HANDLE", "unknown", "d".repeat(80)].map(publisher.findUserByName), Array(4).fill(undefined));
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

test("startup publishes membership before the held profile and keeps its timestamp", async (context) => {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-held-profile-"));
  let held = Promise.withResolvers<void>();
  const members = Array.from({ length: 499 }, (_, index) => String(index));
  const images = ["https://SECURE.GRAVATAR.COM/a/../photo", "http://secure.gravatar.com", "https://user:pass@secure.gravatar.com",
    "https://secure.gravatar.com:443", "https://slack-edge.com", "https://evil-slack-edge.com", "https://a.slack-edge.com.example.org"];
  let now = 0, calls = 0, limited = false, tick: () => Promise<void> = async () => assert.fail("No scheduled refresh");
  const publisher = publishDirectory({
    dataDir, marketChannel: "C123", now: () => now, monotonicNow: () => now, playerIds: () => ["former", "overflow"],
    client: () => ({ members: async () => ({ ok: true, members }), async info({ user }) {
      calls++;
      if (limited) throw new Error("Retry header did not contain a valid timeout (url: https://slack.com/api/users.info, retry-after header: null)");
      await held.promise;
      return { ok: true, user: { real_name: user, profile: { image_72: images[Number(user)] } } };
    } }),
    schedule(refresh) { tick = refresh; return () => {}; }, log: () => {},
  });
  context.after(() => { publisher.stop(); rmSync(dataDir, { recursive: true, force: true }); });
  const read = () => JSON.parse(readFileSync(join(dataDir, "directory.json"), "utf8"));
  await Promise.race([publisher.initial, turn().then(() => assert.fail("Startup waits for the profile"))]);
  const membership = { version: 1, channel: "C123", memberIds: members, updatedAt: new Date(0).toISOString() };
  assert.deepEqual([read(), calls], [membership, 8]);
  now = 1000;
  members[498] = "new-member";
  await tick();
  membership.updatedAt = new Date(now).toISOString();
  assert.deepEqual([read(), calls], [membership, 8]);
  held.resolve();
  await turn();
  const { profiles, ...enrichedMembership } = read();
  assert.deepEqual([enrichedMembership, calls, Object.keys(profiles).sort()], [membership, 500, [...members.slice(0, 498), "former"].sort()]);
  assert.deepEqual(images.map((_, index) => profiles[index]), images.map((_, index) =>
    ({ name: String(index), image: index === 0 ? "https://secure.gravatar.com/photo" : null })));
  limited = true; now += 3_600_000; await tick(); await turn();
  assert.deepEqual([calls, read().profiles], [508, profiles]);
  held = Promise.withResolvers<void>(); limited = false;
  await tick();
  const { fsyncSync } = fs;
  const fault = context.mock.method(fs, "fsyncSync", (descriptor: number) => {
    if (fs.fstatSync(descriptor).isDirectory()) throw new Error("Directory sync failed after rename");
    fsyncSync(descriptor);
  });
  try { syncBuiltinESMExports(); members[0] = "replacement"; now++; await tick(); }
  finally { fault.mock.restore(); syncBuiltinESMExports(); }
  held.resolve(); await turn();
  const { memberIds, updatedAt } = read();
  assert.deepEqual([memberIds, updatedAt], [members, new Date(now).toISOString()]);
});
