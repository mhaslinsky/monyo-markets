import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { resolvePlayer } from "@monyo-markets/contract";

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
