import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { test } from "node:test";
import type { ICruiseResult } from "dependency-cruiser";
import ts from "typescript";

const root = join(import.meta.dirname, "..");
const sourceRoots = ["apps", "packages", "src"];

test("source imports respect repository boundaries", () => {
  const result = spawnSync(process.execPath, [
    "node_modules/dependency-cruiser/bin/dependency-cruise.mjs",
    "--config", ".dependency-cruiser.cjs", "--output-type", "json", ...sourceRoots, "test",
  ], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.error?.message ?? result.stdout + result.stderr);
  const { modules, summary } = JSON.parse(result.stdout) as ICruiseResult;
  assert.ok(summary.totalCruised > 0, "dependency-cruiser scanned " + summary.totalCruised + " modules");
  const missingRoots = ["apps/bot/src/", "packages/", "src/"].filter(path => !modules.some(({ source, followable }) => followable !== false && source.startsWith(path)));
  assert.deepEqual(missingRoots, [], "dependency-cruiser scanned no modules under " + missingRoots.join(", "));
  const expectedRules = [
    "no-bot-imports-from-site", "no-bot-root-imports-from-feature-source", "no-cross-feature-source-imports",
    "no-package-imports-from-apps-or-site", "no-site-imports-from-apps", "no-source-imports-from-tests",
  ].map(name => name + ":error");
  const activeRules = (summary.ruleSetUsed?.forbidden ?? []).map(({ name, severity }) => name + ":" + severity).sort();
  assert.deepEqual(activeRules, expectedRules);
  assert.equal(summary.error, 0, JSON.stringify(summary.violations, null, 2));
});

test("source files use named re-exports", () => {
  const extensions = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
  function sourceFiles(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
      const path = join(directory, entry.name);
      if (entry.isDirectory() && entry.name !== "node_modules") return sourceFiles(path);
      return entry.isFile() && extensions.includes(extname(entry.name)) ? [path] : [];
    });
  }
  const files = sourceRoots.flatMap(directory => sourceFiles(join(root, directory)));
  assert.ok(files.length > 0, "No source files found");
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
    ts.forEachChild(source, function visit(node: ts.Node) {
      if (ts.isExportDeclaration(node) && (!node.exportClause || ts.isNamespaceExport(node.exportClause))) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        assert.fail(relative(root, file) + ":" + (line + 1) + " uses export *");
      }
      ts.forEachChild(node, visit);
    });
  }
});
