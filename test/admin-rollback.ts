import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { openEngine } from "../src/engine.ts";
import { snapshotReader } from "../src/site-snapshots.ts";
import { emptyState, parseState } from "../src/state.ts";

test("67d35c4 preserves admins through a rollback save", async (context) => {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-rollback-"));
  context.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const root = join(import.meta.dirname, "..");
  const archive = execFileSync("git", ["archive", "67d35c4c504373f3b38b7ef43458b60518edf189", "src", "package.json"], { cwd: root });
  execFileSync("tar", ["-xf", "-", "-C", dataDir], { input: archive });
  symlinkSync(join(root, "node_modules"), join(dataDir, "node_modules"));
  const { openEngine: openPrevious }: typeof import("../src/engine.ts") = await import(pathToFileURL(join(dataDir, "src/engine.ts")).href);
  const path = join(dataDir, "state.json");
  writeFileSync(path, JSON.stringify({ ...emptyState(), admins: [] }));
  const options = { dataDir, now: () => 0, adminIds: ["UADMIN"] };
  openEngine(options)[Symbol.dispose]();
  assert.deepEqual(snapshotReader(path, parseState)().admins, ["UADMIN"]);
  const previous = openPrevious(options);
  try { previous.act("UROLLBACK", { kind: "balance" }); } finally { previous[Symbol.dispose](); }
  const saved = parseState(readFileSync(path));
  assert.ok(saved.players.UROLLBACK);
  assert.deepEqual(saved.admins, ["UADMIN"]);
});
