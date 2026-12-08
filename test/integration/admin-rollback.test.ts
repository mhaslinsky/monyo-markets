import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { openEngine } from "../../apps/bot/src/engine/index.ts";
import { snapshotReader } from "@monyo-markets/site-server";
import { emptyState, parseState } from "@monyo-markets/contract";

const rollbackCommit = "67d35c4c504373f3b38b7ef43458b60518edf189";

test("67d35c4 preserves admin state, audit, announcement and promos through a rollback save", async (context) => {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: import.meta.dirname, encoding: "utf8" }).trim();
  const check = spawnSync("git", ["cat-file", "-e", `${rollbackCommit}^{commit}`], { cwd: root });
  if (check.error) throw check.error;
  assert.equal(check.status, 0, `Rollback test requires Git commit ${rollbackCommit}. Fetch the commit and rerun npm test.`);
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-rollback-"));
  context.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const archive = execFileSync("git", ["archive", rollbackCommit, "src", "package.json"], { cwd: root });
  execFileSync("tar", ["-xf", "-", "-C", dataDir], { input: archive });
  symlinkSync(join(root, "node_modules"), join(dataDir, "node_modules"));
  const { openEngine: openPrevious }: typeof import("../../apps/bot/src/engine/index.ts") = await import(pathToFileURL(join(dataDir, "src/engine.ts")).href);
  const path = join(dataDir, "state.json");
  const extraFields = { revision: 9, idempotency: { "earlier-request": { result: "fixture" } } };
  writeFileSync(path, JSON.stringify({ ...emptyState(), admins: [], ...extraFields }));
  const options = { dataDir, now: () => 0, adminIds: ["UADMIN"], isActiveMember: (id: string) => id === "UTARGET" };
  const promos = [{ kicker: "News", headline: "New markets", line: "See what’s live." }];
  const engine = openEngine(options);
  try {
    engine.act("UTARGET", { kind: "balance" });
    engine.act("UADMIN", { kind: "adjustBalance", playerId: "UTARGET", delta: -12, reason: "  Correction  ", source: "site" }, "adjust-request");
    engine.act("UADMIN", { kind: "setAdmin", userId: "UTARGET", enabled: true, reason: "Backup admin", source: "site" }, "grant-request");
    const audit = { reason: "Correction", source: "site" } as const;
    const { id: marketId } = engine.act("UTARGET", { kind: "create", question: "Rain?", criteria: "Weather report",
      closeAt: 1000, decideAt: 2000 });
    engine.act("UADMIN", { ...audit, kind: "editMarket", marketId, criteria: "Official weather report", excludedIds: ["UMOD"] },
      "site:manage:edit-request", "a".repeat(64));
    engine.act("UADMIN", { ...audit, kind: "close", marketId }, "close-request");
    const { settlement } = engine.act("UTARGET", { kind: "resolve", marketId, winner: "YES" });
    engine.act("UADMIN", { ...audit, kind: "reopenMarket", marketId, expectedSettlement: settlement }, "site:manage:reopen-request", "b".repeat(64));
    engine.act("UADMIN", { ...audit, kind: "adjustBalance", playerId: "UTARGET", delta: -1000 }, "drain-request");
    engine.act("UTARGET", { kind: "bankrupt" });
    engine.act("UADMIN", { ...audit, kind: "undoBankruptcy", playerId: "UTARGET" }, "undo-request");
    engine.act("UADMIN", { ...audit, kind: "resetPlayer", playerId: "UTARGET" }, "reset-request");
    engine.act("UADMIN", { ...audit, kind: "adjustBalance", playerId: "UTARGET", delta: -1000 }, "final-drain-request");
    engine.act("UTARGET", { kind: "bankrupt" });
    engine.act("UADMIN", { kind: "setAnnouncement", text: "Rollback fixture" }, "announcement-request");
    engine.act("UADMIN", { kind: "setModerator", userId: "UMOD", enabled: true, reason: "On call", source: "slack" }, "moderator-request");
    engine.act("UADMIN", { kind: "setPromos", promos }, "promos-request");
  } finally { engine[Symbol.dispose](); }
  const before = snapshotReader(path, parseState)();
  const beforeRaw = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(beforeRaw.revision, extraFields.revision + 18);
  assert.equal(before.announcement?.text, "Rollback fixture");
  assert.deepEqual(before.admins, ["UADMIN", "UTARGET"]);
  const previous = openPrevious(options);
  try { previous.act("UROLLBACK", { kind: "balance" }); } finally { previous[Symbol.dispose](); }
  assert.deepEqual(before.interactions, {});
  const edited = Object.values(before.markets)[0];
  assert.equal(edited.criteria, "Official weather report");
  assert.deepEqual(edited.excludedIds, ["UMOD"]);
  assert.equal(edited.settlement, null);
  assert.deepEqual(before.auditLog?.map(({ action, reason, requestId }) => [action, reason, requestId]),
    [["setPromos", undefined, "promos-request"], ["setModerator", "On call", "moderator-request"], ["setAnnouncement", undefined, "announcement-request"],
      ["adjustBalance", "Correction", "final-drain-request"], ["resetPlayer", "Correction", "reset-request"],
      ["undoBankruptcy", "Correction", "undo-request"], ["adjustBalance", "Correction", "drain-request"],
      ["reopenMarket", "Correction", `site:manage:reopen-request:${"b".repeat(64)}`], ["close", "Correction", "close-request"],
      ["editMarket", "Correction", `site:manage:edit-request:${"a".repeat(64)}`], ["setAdmin", "Backup admin", "grant-request"],
      ["adjustBalance", "Correction", "adjust-request"]]);
  const saved = parseState(readFileSync(path));
  assert.ok(saved.players.UROLLBACK);
  assert.deepEqual(saved.promos, promos);
  assert.deepEqual(saved.admins, before.admins);
  assert.deepEqual(saved.moderators, ["UMOD"]);
  assert.deepEqual(saved.auditLog, before.auditLog);
  assert.deepEqual(saved.announcement, before.announcement);
  assert.deepEqual(saved.markets, before.markets);
  assert.deepEqual(saved.players.UTARGET, before.players.UTARGET);
  assert.deepEqual(saved.players.UTARGET.lastBankruptcy,
    { delta: 500, priorCount: 0, priorMonth: null, at: new Date(0).toISOString() });
  const reloaded = openEngine(options);
  try {
    assert.deepEqual(reloaded.readSiteManage("UADMIN", "site:manage:edit-request", "a".repeat(64)), { announcementFailed: false });
    assert.deepEqual(reloaded.readSiteManage("UADMIN", "site:manage:reopen-request", "b".repeat(64)), { announcementFailed: false });
    assert.deepEqual(reloaded.readSiteManage("UADMIN", "site:manage:reopen-request", "c".repeat(64)), { conflict: true });
    assert.deepEqual(reloaded.sitePlayerAdmin("UADMIN", "site:manage:reopen-request", "d".repeat(64),
      { kind: "adjustBalance", playerId: "UTARGET", expectedBalance: before.players.UTARGET.balance, delta: 1, reason: "Correction" }),
    { conflict: true });
  } finally { reloaded[Symbol.dispose](); }
  const raw = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(raw.revision, beforeRaw.revision);
  assert.deepEqual(raw.idempotency, extraFields.idempotency);
});
