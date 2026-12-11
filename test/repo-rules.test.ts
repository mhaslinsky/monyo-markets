import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { test } from "node:test";
import type { ICruiseResult } from "dependency-cruiser";
import ts from "typescript";

const root = join(import.meta.dirname, "..");
const sourceRoots = ["apps", "packages"];

test("the create form leaves select input events to the individual controls", () => {
  const file = join(root, "apps/site/app/(site)/create/create-form.tsx");
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  function findForm(node: ts.Node): ts.JsxOpeningElement | undefined {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(source) === "form") return node;
    return ts.forEachChild(node, findForm);
  }
  const form = findForm(source);
  assert.ok(form);
  assert.ok(!form.attributes.properties.some(attribute =>
    ts.isJsxAttribute(attribute) && attribute.name.getText(source) === "onInput"), "Form input updates can reset a select before change");
});

test("source imports respect repository boundaries", () => {
  const result = spawnSync(process.execPath, [
    "node_modules/dependency-cruiser/bin/dependency-cruise.mjs",
    "--config", ".dependency-cruiser.cjs", "--output-type", "json", ...sourceRoots, "test",
  ], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.error?.message ?? result.stdout + result.stderr);
  const { summary } = JSON.parse(result.stdout) as ICruiseResult;
  assert.ok(summary.totalCruised > 0, "dependency-cruiser scanned " + summary.totalCruised + " modules");
  assert.equal(summary.error, 0, JSON.stringify(summary.violations, null, 2));
});

test("source files use named re-exports", async context => {
  const extensions = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
  function sourceFiles(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
      const path = join(directory, entry.name);
      if (entry.name === "next-env.d.ts") return [];
      if (entry.isDirectory() && !["node_modules", ".next"].includes(entry.name)) return sourceFiles(path);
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
  await context.test("Next site source keeps snapshots outside framework caches", () => {
    for (const file of sourceFiles(join(root, "apps/site"))) {
      const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
      ts.forEachChild(source, function visit(node: ts.Node) {
        if (ts.isStringLiteralLike(node)) {
          const rule = ts.isExpressionStatement(node.parent) ? /^use cache\b/ : /^(next\/cache(?:\.js)?|force-cache)$/;
          assert.doesNotMatch(node.text, rule, relative(root, file));
        }
        if (ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node)) {
          assert.doesNotMatch(node.name.getText(source).replace(/[\x22\x27]/g, ""), /^(revalidate|fetchCache)$/, relative(root, file));
        }
        ts.forEachChild(node, visit);
      });
    }
  });
});
