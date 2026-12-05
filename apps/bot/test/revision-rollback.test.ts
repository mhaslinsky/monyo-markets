import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { openEngine } from "../src/engine/index.ts";

test("67d35c4 loads the new state and preserves revision on save", async (context) => {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: import.meta.dirname, encoding: "utf8" }).trim();
  const git = (args: string[]) => execFileSync("git", args, { cwd: root });
  try { git(["cat-file", "-e", "67d35c4^{commit}"]); } catch (cause) {
    throw new Error("Rollback test requires Git commit 67d35c4. Fetch main with history.", { cause });
  }
  const directory = mkdtempSync(join(tmpdir(), "monyo-rollback-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  symlinkSync(join(root, "node_modules"), join(directory, "node_modules"));
  for (const name of ["engine", "state", "pricing", "storage", "views", "market-art"]) {
    writeFileSync(join(directory, `${name}.ts`), git(["show", `67d35c4:src/${name}.ts`]));
  }
  const { openEngine: openPriorEngine } = await import(pathToFileURL(join(directory, "engine.ts")).href);
  const { parseState: parsePriorState } = await import(pathToFileURL(join(directory, "state.ts")).href);
  const options = { dataDir: directory, now: () => Date.parse("2026-04-01") };
  const path = join(directory, "state.json");
  const newer = openEngine({ ...options, adminIds: ["UADMIN"] });
  try { newer.act("UALICE", { kind: "balance" }); } finally { newer[Symbol.dispose](); }
  assert.equal(parsePriorState(readFileSync(path)).revision, 2);
  const prior = openPriorEngine(options);
  try { prior.act("UBOB", { kind: "balance" }); } finally { prior[Symbol.dispose](); }
  const saved = parsePriorState(readFileSync(path));
  assert.ok(saved.players.UBOB);
  assert.equal(saved.revision, 2);
  assert.deepEqual(saved.admins, ["UADMIN"]);
});
