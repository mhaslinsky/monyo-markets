import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { openEngine } from "../src/engine.ts";

test("39f8856 loads the new state and preserves revision on save", async (context) => {
  const directory = mkdtempSync(join(tmpdir(), "monyo-rollback-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(directory, "node_modules"));
  for (const name of ["engine", "state", "pricing", "storage", "views"]) {
    writeFileSync(join(directory, `${name}.ts`), execFileSync("git", ["show", `39f8856:src/${name}.ts`], { cwd: import.meta.dirname }));
  }
  const { openEngine: openPriorEngine } = await import(pathToFileURL(join(directory, "engine.ts")).href);
  const { parseState: parsePriorState } = await import(pathToFileURL(join(directory, "state.ts")).href);
  const options = { dataDir: directory, now: () => Date.parse("2026-04-01") };
  const path = join(directory, "state.json");
  const newer = openEngine(options);
  try { newer.act("UALICE", { kind: "balance" }); } finally { newer[Symbol.dispose](); }
  assert.equal(parsePriorState(readFileSync(path)).revision, 1);
  const prior = openPriorEngine(options);
  try { prior.act("UBOB", { kind: "balance" }); } finally { prior[Symbol.dispose](); }
  const saved = parsePriorState(readFileSync(path));
  assert.ok(saved.players.UBOB);
  assert.equal(saved.revision, 1);
});
