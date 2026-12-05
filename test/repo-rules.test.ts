import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import ts from "typescript";

const root = join(import.meta.dirname, "..");

test("source imports respect repository boundaries", () => {
  const result = spawnSync(process.execPath, [
    "node_modules/dependency-cruiser/bin/dependency-cruise.mjs",
    "--config", ".dependency-cruiser.cjs", "apps/bot", "packages", "src",
  ], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.error?.message ?? result.stdout + result.stderr);
});

test("source files use named re-exports", () => {
  const extensions = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
  const files = ts.sys.readDirectory(root, extensions, ["**/node_modules/**"], ["apps/**/*", "packages/**/*", "src/**/*"]);
  assert.ok(files.length > 0, "No source files found");
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
    ts.forEachChild(source, function visit(node: ts.Node) {
      if (ts.isExportDeclaration(node) && !node.exportClause) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        assert.fail(relative(root, file) + ":" + (line + 1) + " uses export *");
      }
      ts.forEachChild(node, visit);
    });
  }
});
