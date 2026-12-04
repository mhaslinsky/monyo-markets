import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { openEngine } from "../src/engine.ts";
import { snapshotReader } from "../src/site-snapshots.ts";
import { emptyState, parseState } from "../src/state.ts";

const rollbackCommit = "67d35c4c504373f3b38b7ef43458b60518edf189";

test("67d35c4 preserves admin state and audit through a rollback save", async (context) => {
  const root = join(import.meta.dirname, "..");
  const check = spawnSync("git", ["cat-file", "-e", `${rollbackCommit}^{commit}`], { cwd: root });
  if (check.error) throw check.error;
  assert.equal(check.status, 0, `Rollback test requires Git commit ${rollbackCommit}. Fetch the commit and rerun npm test.`);
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-rollback-"));
  context.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const archive = execFileSync("git", ["archive", rollbackCommit, "src", "package.json"], { cwd: root });
  execFileSync("tar", ["-xf", "-", "-C", dataDir], { input: archive });
  symlinkSync(join(root, "node_modules"), join(dataDir, "node_modules"));
  const { openEngine: openPrevious }: typeof import("../src/engine.ts") = await import(pathToFileURL(join(dataDir, "src/engine.ts")).href);
  const path = join(dataDir, "state.json");
  const extraFields = { revision: 9, idempotency: { "earlier-request": { result: "fixture" } } };
  writeFileSync(path, JSON.stringify({ ...emptyState(), admins: [], ...extraFields }));
  const options = { dataDir, now: () => 0, adminIds: ["UADMIN"], isActiveMember: (id: string) => id === "UTARGET" };
  const engine = openEngine(options);
  try {
    engine.act("UTARGET", { kind: "balance" });
    engine.act("UADMIN", { kind: "adjustBalance", playerId: "UTARGET", delta: -12, reason: "  Correction  ", source: "site" }, "adjust-request");
    engine.act("UADMIN", { kind: "setAdmin", userId: "UTARGET", enabled: true, reason: "Backup admin", source: "site" }, "grant-request");
  } finally { engine[Symbol.dispose](); }
  const before = snapshotReader(path, parseState)();
  const beforeRaw = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(beforeRaw.revision, extraFields.revision + 4);
  assert.deepEqual(before.admins, ["UADMIN", "UTARGET"]);
  assert.deepEqual(before.interactions, {});
  assert.deepEqual(before.auditLog?.map(({ action, reason, requestId }) => [action, reason, requestId]),
    [["setAdmin", "Backup admin", "grant-request"], ["adjustBalance", "Correction", "adjust-request"]]);
  const previous = openPrevious(options);
  try { previous.act("UROLLBACK", { kind: "balance" }); } finally { previous[Symbol.dispose](); }
  const saved = parseState(readFileSync(path));
  assert.ok(saved.players.UROLLBACK);
  assert.deepEqual(saved.admins, before.admins);
  assert.deepEqual(saved.auditLog, before.auditLog);
  assert.equal(saved.players.UTARGET.balance, 988);
  const raw = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(raw.revision, beforeRaw.revision);
  assert.deepEqual(raw.idempotency, extraFields.idempotency);
});
