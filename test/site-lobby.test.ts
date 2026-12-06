import assert from "node:assert/strict";
import test from "node:test";
import { remainingParts } from "@monyo-markets/contract";
import { parseDirectory } from "@monyo-markets/site-server";

const now = Date.parse("2026-12-03T18:00:00Z");
const hours = (value: number) => new Date(now + value * 3_600_000).toISOString();

test("missing and malformed profiles preserve channel membership", () => {
  for (const profiles of [undefined, [], { U01: { name: 42, image: null } }]) {
    const directory = parseDirectory(Buffer.from(JSON.stringify({
      version: 1, channel: "C01", updatedAt: hours(0), memberIds: ["U01"], profiles,
    })));
    assert.ok(directory.members.has("U01"));
    assert.equal(directory.profiles.size, 0);
  }
});

test("names survive missing or rejected images", () => {
  const directory = parseDirectory(Buffer.from(JSON.stringify({
    version: 1, channel: "C01", updatedAt: hours(0), memberIds: ["U01"],
    profiles: { U01: { name: "Sam", image: "http://example.com/photo" }, U02: { name: "Jamie" } },
  })));
  assert.deepEqual([...directory.profiles.values()], [{ name: "Sam", image: null }, { name: "Jamie", image: null }]);
});

test("remaining time splits into four units and clamps at zero", () => {
  assert.deepEqual([remainingParts(90_123_999), remainingParts(0), remainingParts(-1000)], [
    { days: 1, hours: 1, minutes: 2, seconds: 3 },
    ...Array.from({ length: 2 }, () => ({ days: 0, hours: 0, minutes: 0, seconds: 0 })),
  ]);
});
