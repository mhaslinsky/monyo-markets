import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { emptyState, resolvePlayer } from "@monyo-markets/contract";
import type { State } from "@monyo-markets/contract";
import { playerDisplays } from "@monyo-markets/contract/player-display";

test("player details use the directory photo and profile link", () => {
  const image = "https://secure.gravatar.com/avatar/monyo";
  const player = resolvePlayer("U123", new Map([["U123", { name: "Priya Shah", image }]]), true);
  assert.deepEqual([player.name, player.firstName, player.avatar.image, player.profilePath],
    ["Priya Shah", "Priya", image, "/players/U123"]);
});

test("a missing directory profile uses a neutral name and initials", () => {
  const player = resolvePlayer("U456", new Map(), false);
  assert.deepEqual([player.name, player.firstName, player.avatar.initials, player.profilePath],
    ["Unknown player", "Unknown player", "UP", null]);
});

test("viewer access and current membership control equipped flair", () => {
  const subject = {
    balance: 1000, allowancePeriodStart: 0, bankruptcyCount: 0, bankruptcyMonth: null,
    owned: ["title-sharp", "color-blue", "frame-silver"],
    equipped: { title: "title-sharp", nameColor: "color-blue", frame: "frame-silver" },
  };
  const state: State = { ...emptyState(), players: { U123: subject }, moderators: ["UMOD"] };
  const directory = { profiles: new Map([["U123", { name: "Priya Shah", image: null }]]), members: new Set(["U123", "U456"]) };
  const display = (viewerId = "U456") => playerDisplays(state, viewerId, directory).displayPlayer("U123");
  for (const featureFlags of [undefined, { cosmetics: "off" }, { cosmetics: "staff" }] as const) {
    state.featureFlags = featureFlags;
    assert.equal(Object.hasOwn(display(), "flair"), false);
  }
  assert.equal(display("UMOD").flair?.title?.label, "Sharp");
  state.featureFlags = { cosmetics: "everyone" };
  const { flair } = display();
  assert.deepEqual([flair?.title?.label, flair?.nameColor?.color, flair?.frame?.frame], ["Sharp", "blue", "silver"]);
  subject.equipped.title = "title-the-oracle";
  subject.equipped.frame = "frame-unknown";
  subject.owned.push("frame-unknown");
  assert.deepEqual(Object.keys(display().flair ?? {}), ["nameColor"]);
  directory.members.delete("U123");
  assert.deepEqual([display().flair, display().profilePath], [undefined, "/players/U123"]);
});

test("site renderers resolve player profiles through the shared helper", () => {
  const root = join(import.meta.dirname, "..");
  const directLookups = ["apps/site", "packages/site-server/src", "packages/contract/src"].flatMap(directory =>
    readdirSync(join(root, directory), { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile() && /\.tsx?$/.test(entry.name) &&
        !entry.parentPath.split("/").some(part => [".next", "node_modules"].includes(part)))
      .map(entry => join(entry.parentPath, entry.name))
      .filter(file => file !== join(root, "packages/contract/src/player-display.ts") &&
        /\bprofiles\s*\??\.\s*get\s*(?:\?\.)?\s*\(/.test(readFileSync(file, "utf8"))));
  assert.deepEqual(directLookups, []);
});
