import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { parseState } from "@monyo-markets/contract";
import { openEngine } from "../src/engine/index.ts";

test("67d35c4 loads the new state and preserves revision on save", async (context) => {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: import.meta.dirname, encoding: "utf8" }).trim();
  const git = (args: string[]) => execFileSync("git", args, { cwd: root });
  try { git(["cat-file", "-e", "67d35c4^{commit}"]); git(["cat-file", "-e", "824f627^{commit}"]); } catch (cause) {
    throw new Error("Rollback test requires Git commits 67d35c4 and 824f627. Fetch main with history.", { cause });
  }
  const directory = mkdtempSync(join(tmpdir(), "monyo-rollback-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  symlinkSync(join(root, "node_modules"), join(directory, "node_modules"));
  for (const name of ["engine", "state", "pricing", "storage", "views", "market-art"]) {
    writeFileSync(join(directory, `${name}.ts`), git(["show", `67d35c4:src/${name}.ts`]));
  }
  for (const name of ["state", "audit", "market-art", "themes"]) {
    writeFileSync(join(directory, `binary-${name}.ts`), git(["show", `824f627:packages/contract/src/${name}.ts`])
      .toString().replace(/from "\.\/([\w-]+)\.ts"/g, 'from "./binary-$1.ts"'));
  }
  const { parseState: parseBeforeRedemption } = await import(pathToFileURL(join(directory, "binary-state.ts")).href);
  const { openEngine: openPriorEngine } = await import(pathToFileURL(join(directory, "engine.ts")).href);
  const { parseState: parsePriorState } = await import(pathToFileURL(join(directory, "state.ts")).href);
  const options = { dataDir: directory, now: () => Date.parse("2026-04-01") };
  const [requestId, closeAt] = [randomUUID(), options.now() + 86_400_000];
  const path = join(directory, "state.json");
  const trade = (engine: ReturnType<typeof openEngine>, actorId = "UALICE", id = requestId) =>
    engine.siteTrade(actorId, id, "0".repeat(64), { kind: "quote", marketId, trade: "buy", side: "YES", amount: 10 });
  const newer = openEngine({ ...options, adminIds: ["UADMIN"] });
  const marketId = newer.act("UALICE", { kind: "create", question: "Rain?", criteria: "Rain", closeAt, decideAt: closeAt + 1 }).id;
  let quoted;
  try { quoted = trade(newer); } finally { newer[Symbol.dispose](); }
  assert.equal(parsePriorState(readFileSync(path)).revision, 3);
  const prior = openPriorEngine(options);
  try { prior.act("UBOB", { kind: "balance" }); } finally { prior[Symbol.dispose](); }
  const saved = parsePriorState(readFileSync(path));
  assert.ok(saved.players.UBOB);
  assert.equal(saved.revision, 3);
  assert.deepEqual(saved.admins, ["UADMIN"]);
  const reopened = openEngine(options);
  try {
    assert.deepEqual([trade(reopened), trade(reopened, "UBOB")], [{ ...quoted, replayed: true }, { status: 409 }]);
    const buy = (side: string, amount = 10) => reopened.act("UALICE", { kind: "quote", marketId, trade: "buy", side, amount });
    reopened.act("UALICE", { kind: "confirm", quoteId: buy("YES", 50).id });
    reopened.act("UALICE", { kind: "confirm", quoteId: buy("NO").id });
    const pending = buy("NO");
    const bytes = readFileSync(path);
    assert.ok(parseState(bytes).trades[1].redeemed);
    assert.deepEqual(parseBeforeRedemption(bytes), parseState(bytes));
    assert.ok(parseBeforeRedemption(bytes).quotes[pending.id].quote.redeemed);
    const daily = { lastRunDate: "2026-04-01", notedChannels: ["CGENERAL"] };
    reopened.saveDailyMarket(daily);
    const withDaily = readFileSync(path);
    assert.deepEqual(Reflect.get(parseBeforeRedemption(withDaily), "dailyMarket"), daily);
    assert.deepEqual(parseState(withDaily).dailyMarket, daily);
  } finally { reopened[Symbol.dispose](); }
});
