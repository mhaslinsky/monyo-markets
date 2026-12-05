import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openEngine } from "../src/engine/index.ts";
import { emptyState, isKnownAuditEntry, parseState } from "@monyo-markets/contract";

const entry = {
  adminId: "UADMIN", action: "futureAction", subject: "UTARGET", at: new Date(0).toISOString(),
  source: "site", reason: "Correction", requestId: "future-request",
  changes: [{ field: ["balance"], before: 10, after: 20 }],
  payout: { futureFormat: [3, 1, 2] },
};

function stateWith(auditEntry: unknown) {
  return Buffer.from(JSON.stringify({ ...emptyState(), admins: ["UADMIN"], auditLog: [auditEntry] }));
}

test("unrecognized audit entries survive an engine load and save intact", (context) => {
  const dataDir = mkdtempSync(join(tmpdir(), "monyo-audit-"));
  context.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const path = join(dataDir, "state.json");
  writeFileSync(path, stateWith(entry));
  const engine = openEngine({ dataDir, now: () => 0 });
  try {
    assert.equal(engine.act("UTARGET", { kind: "balance" }).balance, 1000);
  } finally { engine[Symbol.dispose](); }
  const saved = parseState(readFileSync(path));
  assert.equal(saved.revision, 1);
  const retained = saved.auditLog?.[0];
  assert.ok(retained);
  assert.equal(isKnownAuditEntry(retained), false);
  assert.equal(JSON.stringify(retained), JSON.stringify(entry));
});

test("unrecognized audit entries require valid common fields", () => {
  for (const override of [
    { action: "future action" }, { adminId: "bad" }, { subject: "" }, { at: "yesterday" },
    { source: "unknown" }, { reason: " padded " }, { requestId: "" }, { changes: [] },
  ]) assert.throws(() => parseState(stateWith({ ...entry, ...override })), /Invalid state field: auditLog/);
});

test("known audit kinds keep strict validation and reject aliases", () => {
  const { payout, ...common } = entry;
  for (const action of ["adjustBalance", "AdjustBalance", "adjustbalance", " adjustBalance "]) {
    assert.throws(() => parseState(stateWith({ ...common, action, reason: undefined })), /Invalid state field: auditLog/);
  }
  assert.throws(() => parseState(stateWith({ ...entry, action: "adjustBalance" })), /Invalid state field: auditLog/);
  const known = parseState(stateWith({ ...common, action: "adjustBalance" })).auditLog?.[0];
  assert.ok(known && isKnownAuditEntry(known));
  assert.deepEqual(known.changes, common.changes);
});
