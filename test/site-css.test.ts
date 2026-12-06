import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { allowedThemeTokens } from "@monyo-markets/contract";
import postcss from "postcss";

const css = postcss.parse(readFileSync(new URL("../apps/site/public/site.css", import.meta.url), "utf8"));

for (const [page, animation] of [
  ["lobby", /^(?:lobby-|(?:ping|tick)\b)/],
  ["results", /^(?:results-|fall\b)/],
] as const) {
  test(`reduced motion disables every ${page} animation`, () => {
    const disabled = new Set<string>();
    const animated = new Set<string>();
    css.walkDecls("animation", declaration => {
      const rule = declaration.parent;
      if (rule?.type !== "rule") return;
      const scope = rule.parent;
      if (scope?.type === "root" && animation.test(declaration.value)) {
        for (const selector of rule.selectors) animated.add(selector);
      }
      if (scope?.type === "atrule" && scope.parent?.type === "root" && scope.name === "media" &&
          /^\(prefers-reduced-motion:\s*reduce\)$/.test(scope.params) && declaration.value === "none") {
        for (const selector of rule.selectors) disabled.add(selector);
      }
    });
    assert.ok(animated.size > 0, `Missing ${page} animation rules`);
    for (const selector of animated) assert.ok(disabled.has(selector), selector);
  });
}

test("result and winner colors use tokens themes cannot override", () => {
  const allowed = new Set<string>(allowedThemeTokens);
  for (const [selector, expected] of [
    [".res-win", ["--win-fill"]], [".res-ribbon", ["--win"]],
    [".stamp", ["--win-fill"]], [".confetti", ["--win-fill", "--yes-fill", "--hype-2"]],
  ] as const) {
    const rule = css.nodes.find(node => node.type === "rule" && node.selector === selector);
    assert.ok(rule?.type === "rule", `Missing rule: ${selector}`);
    const tokens = new Set<string>();
    rule.walkDecls(declaration => {
      for (const [, token] of declaration.value.matchAll(/var\((--[\w-]+)\)/g)) tokens.add(token);
    });
    assert.deepEqual([...tokens], expected, selector);
    assert.ok([...tokens].every(token => !allowed.has(token)), selector);
  }
});
